import { env } from "@typebot.io/env";
import { ky } from "@typebot.io/lib/ky";
import { decrypt } from "./decrypt";
import { encrypt } from "./encrypt";
import { getCredentials } from "./getCredentials";
import {
  needsReconnection,
  RefreshConflict,
  reserveRefresh,
} from "./reserveRefresh";
import type { GoogleSheetsCredentials } from "./schemas";

export class SheetsReconnectRequired extends Error {}

const TOKEN_URL = "https://oauth2.googleapis.com/token" as const;

export const getGoogleSheetsAccessToken = async (
  credentialsId: string,
  credentials: { type: string; iv: string; data: string; workspaceId: string },
) => {
  if (credentials.type !== "google sheets")
    throw new Error("Wrong credentials type");
  const decryptedData = await decrypt(credentials.data, credentials.iv);
  const { refresh_token, expiry_date, access_token } =
    decryptedData as GoogleSheetsCredentials["data"];
  if (access_token && expiry_date && expiry_date > Date.now() + 300000)
    return access_token;
  const client = {
    id: env.GOOGLE_SHEETS_CLIENT_ID,
    secret: env.GOOGLE_SHEETS_CLIENT_SECRET,
  };
  if (!refresh_token) throw new SheetsReconnectRequired();
  if (!client.id || !client.secret) throw new Error("Missing Sheets client");
  const commit = await reserveRefresh({
    id: credentialsId,
    type: credentials.type,
    data: credentials.data,
    iv: credentials.iv,
    owner: { workspaceId: credentials.workspaceId },
  }).catch((error: unknown) => {
    if (error instanceof RefreshConflict) return null;
    throw error;
  });
  if (!commit) {
    // Another request may be exchanging this token. Only read its result.
    for (const delay of [50, 150, 300, 500]) {
      await new Promise((resolve) => setTimeout(resolve, delay));
      const latest = await getCredentials(
        credentialsId,
        credentials.workspaceId,
      );
      if (latest?.type !== credentials.type) break;
      if (needsReconnection(latest.refreshReservationId))
        throw new SheetsReconnectRequired();
      if (latest.iv === credentials.iv && latest.data === credentials.data)
        continue;
      const updated = (await decrypt(
        latest.data,
        latest.iv,
      )) as GoogleSheetsCredentials["data"];
      if (
        updated.access_token &&
        updated.expiry_date &&
        updated.expiry_date > Date.now() + 300000
      )
        return updated.access_token;
      break;
    }
    throw new RefreshConflict();
  }
  const tokens = await ky
    .post(TOKEN_URL, {
      json: {
        grant_type: "refresh_token",
        refresh_token,
        client_id: client.id,
        client_secret: client.secret,
      },
    })
    .json()
    .catch(async (error: unknown) => {
      if (
        error &&
        typeof error === "object" &&
        "response" in error &&
        error.response instanceof Response &&
        error.response.status === 400
      ) {
        const body: unknown = await error.response.json().catch(() => null);
        if (
          body &&
          typeof body === "object" &&
          "error" in body &&
          body.error === "invalid_grant"
        ) {
          await commit("reconnect");
          throw new SheetsReconnectRequired();
        }
      }
      throw new Error("Sheets token exchange failed");
    });

  if (
    !tokens ||
    typeof tokens !== "object" ||
    !("access_token" in tokens) ||
    !("expires_in" in tokens) ||
    typeof tokens.access_token !== "string" ||
    typeof tokens.expires_in !== "number" ||
    !tokens.access_token ||
    !Number.isFinite(tokens.expires_in) ||
    tokens.expires_in <= 0
  )
    throw new Error("Invalid tokens returned from the auth provider");

  const rotated = "refresh_token" in tokens ? tokens.refresh_token : undefined;
  if (rotated !== undefined && (typeof rotated !== "string" || !rotated))
    throw new Error("Invalid refresh token");
  const newTokens = {
    ...decryptedData,
    refresh_token: rotated ?? refresh_token,
    access_token: tokens.access_token,
    expiry_date: Date.now() + tokens.expires_in * 1000,
  } satisfies GoogleSheetsCredentials["data"];

  await commit(await encrypt(newTokens));
  return newTokens.access_token;
};
