import { TRPCError } from "@trpc/server";
import { encrypt } from "@typebot.io/credentials/encrypt";
import { env } from "@typebot.io/env";
import { forgedBlocks } from "@typebot.io/forge-repository/definitions";
import { z } from "@typebot.io/zod";
import ky from "ky";

/**
 * Exchange the code for an offline grant. Require Gmail access before replacing
 * an account and encrypt only the tokens and any user-supplied app.
 */
export const exchangeOAuthCode = async ({
  blockType,
  customClient: requestedClient,
  code,
}: {
  blockType: string;
  customClient?: { id: string; secret: string };
  code: string;
}) => {
  const auth = Object.values(forgedBlocks).find(
    (block) => block.id === blockType,
  )?.auth;
  if (auth?.type !== "oauth")
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: "Block is not an OAuth block",
    });

  const keys = auth.defaultClientEnvKeys;
  const defaultId = keys && process.env[keys.id];
  const customClient =
    requestedClient?.id === defaultId ? undefined : requestedClient;
  const client = customClient ?? {
    id: defaultId,
    secret: keys && process.env[keys.secret],
  };
  if (!client.id || !client.secret)
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: "Configure an OAuth client ID and secret before connecting.",
    });

  const response = await ky
    .post(auth.tokenUrl, {
      json: {
        grant_type: "authorization_code",
        code,
        client_id: client.id,
        client_secret: client.secret,
        redirect_uri: `${env.NEXTAUTH_URL}/oauth/redirect`,
      },
    })
    .json()
    .catch(() => undefined);
  const tokens = tokenResponse.safeParse(response);
  if (!tokens.success)
    throw new TRPCError({
      code: "BAD_REQUEST",
      message:
        "Could not authorize the account. Check the OAuth app and reconnect.",
    });

  if (
    blockType === "gmail" &&
    !tokens.data.scope
      ?.split(" ")
      .includes("https://www.googleapis.com/auth/gmail.modify")
  )
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: "Reconnect and grant Gmail access to use this account.",
    });

  return encrypt({
    accessToken: tokens.data.access_token,
    refreshToken: tokens.data.refresh_token,
    expiryDate: Date.now() + tokens.data.expires_in * 1000,
    customClient,
  });
};

const tokenResponse = z.object({
  scope: z.string().optional(),
  access_token: z.string().min(1),
  refresh_token: z.string().min(1),
  expires_in: z.number().positive(),
});
