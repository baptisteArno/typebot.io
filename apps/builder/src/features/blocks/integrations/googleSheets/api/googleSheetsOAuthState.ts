import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { ORPCError } from "@orpc/server";
import { env } from "@typebot.io/env";
import { getSigningSecret } from "@typebot.io/env/getSigningSecret";
import { z } from "zod";
import { getWorkspaceSettingsOrigin } from "@/features/workspace/helpers/getWorkspaceSettingsOrigin";
import { getWorkspaceSettingsPath } from "@/features/workspace/helpers/getWorkspaceSettingsPath";

const stateDurationMs = 10 * 60 * 1000;
const stateDurationSeconds = stateDurationMs / 1000;
export const googleSheetsOAuthStateCookieName =
  "typebot-google-sheets-oauth-state";

export const googleSheetsOAuthContextSchema = z
  .object({
    redirectUrl: z.string().optional(),
    workspaceId: z.string(),
    typebotId: z.string().optional(),
    blockId: z.string().optional(),
  })
  .refine(({ typebotId, blockId }) => Boolean(typebotId) === Boolean(blockId), {
    message: "typebotId and blockId should be provided together",
  });

const googleSheetsOAuthStatePayloadSchema = z
  .object({
    userId: z.string(),
    nonce: z.string(),
    workspaceId: z.string(),
    redirectPath: z
      .string()
      .startsWith("/")
      .refine((path) => !path.startsWith("//")),
    typebotId: z.string().optional(),
    blockId: z.string().optional(),
    reconnect: z
      .object({
        credentialsId: z.string().min(1),
        snapshotHash: z.string().min(1),
      })
      .optional(),
    expiresAt: z.number().int().positive(),
  })
  .refine(({ typebotId, blockId }) => Boolean(typebotId) === Boolean(blockId), {
    message: "typebotId and blockId should be provided together",
  });

type GoogleSheetsOAuthStatePayload = z.infer<
  typeof googleSheetsOAuthStatePayloadSchema
>;

export const createGoogleSheetsOAuthState = ({
  input,
  userId,
  reconnect,
}: {
  input: z.infer<typeof googleSheetsOAuthContextSchema>;
  userId: string;
  reconnect?: GoogleSheetsOAuthStatePayload["reconnect"];
}) => {
  const nonce = randomBytes(32).toString("base64url");
  const encodedPayload = Buffer.from(
    JSON.stringify({
      userId,
      nonce,
      reconnect,
      workspaceId: input.workspaceId,
      redirectPath: getSafeRedirectPath(input.redirectUrl, input.workspaceId),
      typebotId: input.typebotId,
      blockId: input.blockId,
      expiresAt: Date.now() + stateDurationMs,
    }),
  ).toString("base64url");

  // Older callbacks must reject reconnects instead of silently creating another row.
  const signedPayload = reconnect
    ? `reconnect.${encodedPayload}`
    : encodedPayload;
  return {
    state: `${signedPayload}.${createStateSignature(signedPayload)}`,
    cookie: createGoogleSheetsOAuthStateCookie(nonce),
  };
};

export const parseGoogleSheetsOAuthState = (
  state: string,
): GoogleSheetsOAuthStatePayload => {
  try {
    const parts = state.split(".");
    const signature = parts.pop();
    const signedPayload = parts.join(".");
    if (!signature || !hasValidSignature(signedPayload, signature))
      return throwInvalidOAuthState();
    const encodedPayload = parts.pop();
    if (!encodedPayload) return throwInvalidOAuthState();

    const payload = googleSheetsOAuthStatePayloadSchema.parse(
      JSON.parse(Buffer.from(encodedPayload, "base64url").toString()),
    );

    if (payload.expiresAt <= Date.now()) throwInvalidOAuthState();
    if (payload.reconnect) {
      if (
        parts.length !== 1 ||
        parts[0] !== "reconnect" ||
        payload.typebotId !== undefined ||
        payload.blockId !== undefined
      )
        throwInvalidOAuthState();
    } else if (parts.length !== 0) throwInvalidOAuthState();

    return payload;
  } catch {
    return throwInvalidOAuthState();
  }
};

export const clearGoogleSheetsOAuthStateCookie = () =>
  createGoogleSheetsOAuthStateCookie("", 0);

const getSafeRedirectPath = (
  redirectUrl: string | undefined,
  workspaceId: string,
) => {
  if (!redirectUrl) return "/typebots";

  try {
    const appUrl = new URL(env.NEXTAUTH_URL);
    const url = new URL(redirectUrl, appUrl);
    if (url.origin !== appUrl.origin) return "/typebots";
    if (url.pathname.startsWith("//")) return "/typebots";
    if (
      url.pathname.endsWith(
        getWorkspaceSettingsPath(workspaceId, "credentials"),
      )
    ) {
      const origin = getWorkspaceSettingsOrigin(
        Object.fromEntries(url.searchParams),
      );
      if (origin) return `${url.pathname}?${new URLSearchParams(origin)}`;
    }
    return url.pathname;
  } catch {
    return "/typebots";
  }
};

const createStateSignature = (encodedPayload: string) =>
  createHmac("sha256", getSigningSecret("SHEETS_STATE_SECRET"))
    .update(encodedPayload)
    .digest("base64url");

const hasValidSignature = (encodedPayload: string, signature: string) => {
  const expectedSignature = Buffer.from(createStateSignature(encodedPayload));
  const candidateSignature = Buffer.from(signature);
  if (expectedSignature.byteLength !== candidateSignature.byteLength)
    return false;
  return timingSafeEqual(expectedSignature, candidateSignature);
};

const createGoogleSheetsOAuthStateCookie = (
  value: string,
  maxAge = stateDurationSeconds,
) =>
  [
    `${googleSheetsOAuthStateCookieName}=${value}`,
    `Max-Age=${maxAge}`,
    "Path=/api/credentials/google-sheets/callback",
    "HttpOnly",
    "SameSite=Lax",
    getSecureCookieAttribute(),
  ]
    .filter(Boolean)
    .join("; ");

const getSecureCookieAttribute = () =>
  new URL(env.NEXTAUTH_URL).protocol === "https:" ? "Secure" : "";

const throwInvalidOAuthState = (): never => {
  throw new ORPCError("BAD_REQUEST", { message: "Invalid OAuth state" });
};
