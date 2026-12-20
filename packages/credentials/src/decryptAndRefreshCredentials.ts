import { forgedBlocks } from "@typebot.io/forge-repository/definitions";
import prisma from "@typebot.io/prisma";
import { z } from "@typebot.io/zod";
import ky from "ky";
import { decrypt } from "./decrypt";
import { encrypt } from "./encrypt";
import { googleAccountSchema } from "./googleAccountSchema";
import { parseOAuthClient } from "./parseOAuthClient";

import { RefreshConflict, reserveRefresh } from "./reserveRefresh";

/**
 * Refresh expired OAuth tokens only for the selected block and owner. Preserve
 * user-supplied apps and never overwrite a newer connection during a refresh.
 * OAuth actions receive only the access token.
 */
export const decryptAndRefreshCredentialsData = async (
  credentials: { id: string; data: string; iv: string; type: string },
  blockType: keyof typeof forgedBlocks,
  scope: { userId: string } | { workspaceId: string },
) => {
  if (credentials.type !== blockType) return;
  const data = await decrypt(credentials.data, credentials.iv);
  const auth = forgedBlocks[blockType].auth;
  if (auth?.type !== "oauth") return data;

  const account = googleAccountSchema
    .optional()
    .safeParse("googleAccount" in data ? data.googleAccount : undefined);
  if (!account.success) return;
  const keys = auth.defaultClientEnvKeys;
  const defaultId = keys && process.env[keys.id];
  const parsedClient = parseOAuthClient(data, defaultId);
  if (!parsedClient) return;
  const { customClient } = parsedClient;
  const stored = storedTokens.safeParse(
    "credentials" in data ? data.credentials : data,
  );
  if (!stored.success) return;
  const { accessToken, refreshToken, expiryDate } = stored.data;
  if (accessToken && expiryDate && expiryDate > Date.now())
    return { accessToken };
  if (!refreshToken) return;

  const client = customClient ?? {
    id: defaultId,
    secret: keys && process.env[keys.secret],
  };
  if (!client.id || !client.secret) return;

  const commit = await reserveRefresh({ ...credentials, owner: scope }).catch(
    (error: unknown) => {
      if (error instanceof RefreshConflict) return;
      throw error;
    },
  );
  if (!commit) {
    // Only reuse a concurrent renewal of this grant, never a reconnected account.
    const current = {
      where: { id: credentials.id, type: blockType, ...scope },
      select: { data: true, iv: true, refreshReservationId: true },
    };
    for (const delay of [50, 150, 300, 500]) {
      await new Promise((resolve) => setTimeout(resolve, delay));
      const winner =
        "userId" in scope
          ? await prisma.userCredentials.findFirst(current)
          : await prisma.credentials.findFirst(current);
      if (!winner) return;
      if (winner.refreshReservationId) continue;
      const currentData = await decrypt(winner.data, winner.iv);
      const currentClient = parseOAuthClient(currentData, defaultId);
      if (!currentClient || currentClient.customClient?.id !== customClient?.id)
        return;
      const latest = storedTokens.safeParse(currentData);
      if (
        latest.success &&
        latest.data.refreshToken === refreshToken &&
        latest.data.accessToken &&
        latest.data.expiryDate &&
        latest.data.expiryDate > Date.now()
      )
        return { accessToken: latest.data.accessToken };
      return;
    }
    return;
  }
  const response = await ky
    .post(auth.tokenUrl, {
      json: {
        grant_type: "refresh_token",
        refresh_token: refreshToken,
        client_id: client.id,
        client_secret: client.secret,
      },
    })
    .json()
    .catch(() => undefined);
  const tokens = refreshedTokens.safeParse(response);
  if (!tokens.success) return;

  const { encryptedData, iv } = await encrypt({
    googleAccount: account.data,
    accessToken: tokens.data.access_token,
    refreshToken: tokens.data.refresh_token ?? refreshToken,
    expiryDate: Date.now() + tokens.data.expires_in * 1000,
    customClient,
  });
  await commit({ encryptedData, iv });
  return { accessToken: tokens.data.access_token };
};

const storedTokens = z.object({
  accessToken: z.string().optional(),
  refreshToken: z.string().optional(),
  expiryDate: z.number().optional(),
});
const refreshedTokens = z.object({
  access_token: z.string().min(1),
  refresh_token: z.string().min(1).optional(),
  expires_in: z.number().positive(),
});
