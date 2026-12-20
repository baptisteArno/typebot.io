import { createHash, randomBytes } from "node:crypto";

export const generateApiToken = () => randomBytes(32).toString("base64url");

export const hashApiToken = (apiToken: string) =>
  createHash("sha256").update(apiToken).digest("hex");

export const isHashedApiToken = (apiToken: string) =>
  /^[0-9a-f]{64}$/i.test(apiToken);

export const getApiTokenLookup = (authorization?: string | null) => {
  const token = authorization?.match(/^Bearer[ \t]+([^\s,]+)$/i)?.[1];
  if (!token || isHashedApiToken(token)) return;
  return { token, digest: hashApiToken(token) };
};

export const isApiTokenIssuancePaused = () => {
  const setting = process.env.TYPEBOT_API_TOKEN_ISSUANCE_PAUSED;
  return setting !== undefined && setting !== "false";
};
