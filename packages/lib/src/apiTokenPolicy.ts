import { randomUUID } from "node:crypto";
import { isApiTokenIssuancePaused } from "./apiToken";

const readCutoff = () => {
  const value = process.env.TYPEBOT_API_TOKEN_VALID_AFTER;
  if (value === undefined) return null;
  const cutoff = new Date(value);
  if (!Number.isFinite(cutoff.getTime()) || cutoff.toISOString() !== value)
    return "invalid";
  return cutoff;
};

export const getApiTokenCutoff = () => {
  const value = readCutoff();
  if (value === "invalid")
    throw new Error("Invalid API token cutoff. Expected an ISO UTC timestamp.");
  return value;
};

export const getApiTokenStatus = (createdAt: Date): "revoked" | "active" => {
  const cutoff = getApiTokenCutoff();
  return cutoff && createdAt <= cutoff ? "revoked" : "active";
};

// Only the server-side database adapter assigns this opaque primary key on
// sign-in. Session renewal updates expiry, never the ID or the session cookie.
// An unmarked session can keep working but cannot mint a replacement token.
export const newSessionIdForApiTokens = () => {
  const cutoff = readCutoff();
  if (
    !cutoff ||
    cutoff === "invalid" ||
    isApiTokenIssuancePaused() ||
    Date.now() <= cutoff.getTime()
  )
    return;
  return `api-v1.${cutoff.getTime()}.${randomUUID()}`;
};

export type ApiTokenIssuance = "available" | "paused" | "signInRequired";

export const getApiTokenIssuance = (session: unknown): ApiTokenIssuance => {
  if (isApiTokenIssuancePaused()) return "paused";
  if (!session) return "signInRequired";
  const cutoff = readCutoff();
  if (!cutoff) return "available";
  if (cutoff === "invalid" || Date.now() <= cutoff.getTime()) return "paused";
  if (
    typeof session !== "object" ||
    !("id" in session) ||
    typeof session.id !== "string"
  )
    return "signInRequired";
  const prefix = `api-v1.${cutoff.getTime()}.`;
  return session.id.startsWith(prefix) &&
    /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(
      session.id.slice(prefix.length),
    )
    ? "available"
    : "signInRequired";
};
