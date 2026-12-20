import { ORPCError } from "@orpc/server";
import { env } from "@typebot.io/env";
import {
  createGoogleSheetsClient,
  googleSheetsScopes,
} from "./createGoogleSheetsClient";

export const exchangeGoogleSheetsCode = async (code: string) => {
  const client = createGoogleSheetsClient();
  // Provider errors can include the token request. Never pass them to logging middleware.
  const response = await client.getToken(code).catch(() => null);
  const tokens = response?.tokens;
  if (!tokens?.access_token)
    throw new ORPCError("BAD_REQUEST", {
      message: "Restart the Google Sheets connection.",
    });
  const info = await client.getTokenInfo(tokens.access_token).catch(() => null);
  if (
    !info?.email ||
    googleSheetsScopes.some((scope) => !info.scopes.includes(scope))
  )
    throw new ORPCError("BAD_REQUEST", {
      message: "Grant all requested Google Sheets permissions.",
    });
  return {
    email: info.email,
    verified:
      Boolean(env.GOOGLE_SHEETS_CLIENT_ID) &&
      String(info.email_verified) === "true" &&
      info.aud === env.GOOGLE_SHEETS_CLIENT_ID,
    data: { ...tokens, googleSubject: info.sub },
  };
};
