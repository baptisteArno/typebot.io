import { ORPCError } from "@orpc/server";
import { encrypt } from "@typebot.io/credentials/encrypt";
import { env } from "@typebot.io/env";
import { getRuntimeVariable } from "@typebot.io/env/getRuntimeVariable";
import { ky } from "@typebot.io/lib/ky";
import { z } from "zod";
import { getOAuthBlockDefinition } from "./getOAuthBlockDefinition";

export const exchangeOAuthCode = async ({
  blockType,
  customClient: requestedClient,
  code,
}: {
  blockType: string;
  customClient?: { id: string; secret: string };
  code: string;
}) => {
  const { auth } = getOAuthBlockDefinition(blockType);

  const keys = auth.defaultClientEnvKeys;
  const defaultId = keys && getRuntimeVariable(keys.id);
  const customClient =
    requestedClient?.id === defaultId ? undefined : requestedClient;
  const client = customClient ?? {
    id: defaultId,
    secret: keys && getRuntimeVariable(keys.secret),
  };
  if (!client.id || !client.secret)
    throw new ORPCError("BAD_REQUEST", {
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
    throw new ORPCError("BAD_REQUEST", {
      message:
        "Could not authorize the account. Check the OAuth app and reconnect.",
    });

  if (
    blockType === "gmail" &&
    !tokens.data.scope
      ?.split(" ")
      .includes("https://www.googleapis.com/auth/gmail.modify")
  )
    throw new ORPCError("BAD_REQUEST", {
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
