import { ORPCError } from "@orpc/server";
import { IntegrationBlockType } from "@typebot.io/blocks-integrations/constants";
import { encrypt } from "@typebot.io/credentials/encrypt";
import { env } from "@typebot.io/env";
import { parseGroups } from "@typebot.io/groups/helpers/parseGroups";
import prisma from "@typebot.io/prisma";
import type { Prisma } from "@typebot.io/prisma/types";
import type { User } from "@typebot.io/user/schemas";
import { cookies } from "next/headers";
import { z } from "zod";
import { getWorkspaceSettingsPath } from "@/features/workspace/helpers/getWorkspaceSettingsPath";
import type { GoogleSheetsReconnectResult } from "../googleSheetsReconnectResult";
import { exchangeGoogleSheetsCode } from "./exchangeGoogleSheetsCode";
import { getAuthorizedGoogleSheetsOAuthResources } from "./getAuthorizedGoogleSheetsOAuthResources";
import {
  clearGoogleSheetsOAuthStateCookie,
  googleSheetsOAuthStateCookieName,
  parseGoogleSheetsOAuthState,
} from "./googleSheetsOAuthState";
import { reconnectGoogleSheets } from "./reconnectGoogleSheets";

export const handleCallbackInputSchema = z.object({
  code: z.string().optional(),
  error: z.string().optional(),
  state: z.string(),
});

export const handleHandleCallback = async ({
  input: { code, state, error },
  context: { user },
}: {
  input: z.infer<typeof handleCallbackInputSchema>;
  context: { user: Pick<User, "id" | "email"> };
}) => {
  const oauthState = parseGoogleSheetsOAuthState(state);
  const stateCookie = (await cookies()).get(googleSheetsOAuthStateCookieName);

  if (oauthState.userId !== user.id || stateCookie?.value !== oauthState.nonce)
    throw new ORPCError("BAD_REQUEST", {
      message: "Invalid OAuth state",
    });

  if (oauthState.reconnect) {
    const result: GoogleSheetsReconnectResult =
      code && !error
        ? await reconnectGoogleSheets({
            ...oauthState.reconnect,
            workspaceId: oauthState.workspaceId,
            user,
            code,
          }).catch(() => "failed" as const)
        : "cancelled";
    const { searchParams } = new URL(oauthState.redirectPath, env.NEXTAUTH_URL);
    searchParams.set("sheetsReconnect", result);
    return {
      headers: {
        location: `${getWorkspaceSettingsPath(oauthState.workspaceId, "credentials")}?${searchParams}`,
        "set-cookie": clearGoogleSheetsOAuthStateCookie(),
      },
    };
  }
  if (!code || error)
    throw new ORPCError("BAD_REQUEST", {
      message: "Restart the Google Sheets connection.",
    });

  const { typebot } = await getAuthorizedGoogleSheetsOAuthResources({
    workspaceId: oauthState.workspaceId,
    typebotId: oauthState.typebotId,
    user,
  });

  const { email, data } = await exchangeGoogleSheetsCode(code);
  const { encryptedData, iv } = await encrypt(data);
  const credentials = {
    name: email,
    type: "google sheets",
    workspaceId: oauthState.workspaceId,
    data: encryptedData,
    iv,
  } satisfies Prisma.Prisma.CredentialsUncheckedCreateInput;

  await prisma.$transaction(async (tx) => {
    // MySQL with Prisma relation emulation can split updateMany into a read
    // and a write. Lock before the transaction takes its first snapshot.
    if (oauthState.typebotId && env.DATABASE_URL?.startsWith("mysql://"))
      await tx.$queryRaw`SELECT id FROM Typebot WHERE id = ${oauthState.typebotId} FOR UPDATE`;

    const createdCredentials = await tx.credentials.create({
      data: credentials,
      select: {
        id: true,
      },
    });

    if (!typebot || !oauthState.typebotId || !oauthState.blockId)
      return createdCredentials;

    let found = false;
    const groups = parseGroups(typebot.groups, {
      typebotVersion: typebot.version,
    }).map((group) => {
      const block = group.blocks.find(
        (block) => block.id === oauthState.blockId,
      );
      if (!block || block.type !== IntegrationBlockType.GOOGLE_SHEETS)
        return group;
      found = true;
      return {
        ...group,
        blocks: group.blocks.map((block) => {
          if (
            block.type !== IntegrationBlockType.GOOGLE_SHEETS ||
            block.id !== oauthState.blockId
          )
            return block;
          return {
            ...block,
            options:
              "options" in block
                ? { ...block.options, credentialsId: createdCredentials.id }
                : {
                    credentialsId: createdCredentials.id,
                  },
          };
        }),
      };
    });

    if (!found)
      throw new ORPCError("CONFLICT", {
        message: "Sheets block changed. Restart the connection.",
      });
    const updated = await tx.typebot.updateMany({
      where: {
        id: oauthState.typebotId,
        updatedAt: typebot.updatedAt,
        workspaceId: oauthState.workspaceId,
      },
      data: {
        groups,
      },
    });

    if (updated.count !== 1)
      throw new ORPCError("CONFLICT", {
        message: "Typebot changed. Restart the connection.",
      });
    return createdCredentials;
  });

  if (!oauthState.typebotId || !oauthState.blockId) {
    return {
      headers: {
        location: oauthState.redirectPath,
        "set-cookie": clearGoogleSheetsOAuthStateCookie(),
      },
    };
  }

  return {
    headers: {
      location: `${oauthState.redirectPath}?${new URLSearchParams({
        blockId: oauthState.blockId,
      })}`,
      "set-cookie": clearGoogleSheetsOAuthStateCookie(),
    },
  };
};
