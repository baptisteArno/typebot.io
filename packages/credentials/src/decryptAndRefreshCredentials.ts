import { forgedBlocks } from "@typebot.io/forge-repository/definitions";
import { ky } from "@typebot.io/lib/ky";
import { decrypt } from "./decrypt";
import { encrypt } from "./encrypt";
import { reserveRefresh } from "./reserveRefresh";
import type { Credentials } from "./schemas";

export const decryptAndRefreshCredentialsData = async (
  credentials: {
    id: string;
    data: string;
    iv: string;
    type: Credentials["type"];
    owner: { userId: string } | { workspaceId: string };
  },
  defaultClientEnvKeys:
    | {
        id: string;
        secret: string;
      }
    | undefined,
) => {
  if (!credentials) return;
  const decryptedData = await decrypt(credentials.data, credentials.iv);
  const blockDef = forgedBlocks[credentials.type as keyof typeof forgedBlocks];
  if (blockDef.auth?.type === "oauth") {
    const {
      customClient,
      client: storedClient,
      refreshToken,
      expiryDate,
    } = decryptedData as {
      client?: { id: string; secret: string };
      customClient?: {
        id: string;
        secret: string;
      };
      refreshToken: string;
      expiryDate: number;
    };
    const client =
      customClient ||
      storedClient ||
      (defaultClientEnvKeys
        ? {
            id: process.env[defaultClientEnvKeys.id],
            secret: process.env[defaultClientEnvKeys.secret],
          }
        : undefined);

    if (!client?.id || !client.secret)
      throw new Error("No client found for oauth block");

    if (expiryDate && expiryDate > Date.now())
      return {
        ...decryptedData,
        client,
      };

    if (!refreshToken) throw new Error("Missing OAuth refresh token");
    try {
      const commit = await reserveRefresh(credentials);
      const tokens = await ky
        .post(blockDef.auth.tokenUrl, {
          json: {
            grant_type: "refresh_token",
            refresh_token: refreshToken,
            client_id: client.id,
            client_secret: client.secret,
          },
        })
        .json();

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

      const rotated =
        "refresh_token" in tokens ? tokens.refresh_token : undefined;
      if (rotated !== undefined && (typeof rotated !== "string" || !rotated))
        throw new Error("Invalid refresh token");
      const newTokens = {
        accessToken: tokens.access_token,
        refreshToken: rotated ?? refreshToken,
        expiryDate: Date.now() + (tokens.expires_in ?? 0) * 1000,
      };

      await commit(await encrypt({ ...decryptedData, ...newTokens }));
      return {
        ...newTokens,
        client,
      };
    } catch {
      throw new Error(
        "OAuth refresh failed. Check the connection before retrying.",
      );
    }
  }
  return decryptedData;
};
