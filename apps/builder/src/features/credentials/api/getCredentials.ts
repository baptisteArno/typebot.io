import { TRPCError } from "@trpc/server";
import { decrypt } from "@typebot.io/credentials/decrypt";
import { parseOAuthClient } from "@typebot.io/credentials/parseOAuthClient";
import { forgedBlocks } from "@typebot.io/forge-repository/definitions";
import prisma from "@typebot.io/prisma";
import { z } from "@typebot.io/zod";
import { isWriteWorkspaceForbidden } from "@/features/workspace/helpers/isWriteWorkspaceForbidden";
import { authenticatedProcedure } from "@/helpers/server/trpc";

export const getCredentials = authenticatedProcedure
  .input(
    z.discriminatedUnion("scope", [
      z.object({
        scope: z.literal("workspace"),
        workspaceId: z.string(),
        credentialsId: z.string(),
      }),
      z.object({
        scope: z.literal("user"),
        credentialsId: z.string(),
      }),
    ]),
  )
  .query(async ({ input, ctx: { user } }) => {
    if (input.scope === "user") {
      const credentials = await prisma.userCredentials.findFirst({
        where: {
          id: input.credentialsId,
          userId: user.id,
        },
      });
      if (!credentials)
        throw new TRPCError({
          code: "NOT_FOUND",
          message: "Credentials not found",
        });
      return getEditableCredentials(credentials);
    }
    const workspace = await prisma.workspace.findFirst({
      where: {
        id: input.workspaceId,
      },
      select: {
        id: true,
        members: true,
      },
    });
    if (!workspace || isWriteWorkspaceForbidden(workspace, user))
      throw new TRPCError({
        code: "NOT_FOUND",
        message: "Workspace not found",
      });

    const credentials = await prisma.credentials.findFirst({
      where: {
        id: input.credentialsId,
        workspaceId: workspace.id,
      },
      select: {
        type: true,
        data: true,
        iv: true,
        name: true,
      },
    });

    if (!credentials)
      throw new TRPCError({
        code: "NOT_FOUND",
        message: "Credentials not found",
      });

    return getEditableCredentials(credentials);
  });

const getEditableCredentials = async (credentials: {
  name: string;
  type: string;
  data: string;
  iv: string;
}) => {
  const { name, type } = credentials;
  if (type === "google sheets") return { name, data: {} };
  const data = await decrypt(credentials.data, credentials.iv);
  if (type !== "gmail") return { name, data };
  const auth = forgedBlocks.gmail.auth;
  const keys = auth?.type === "oauth" && auth.defaultClientEnvKeys;
  const client = parseOAuthClient(
    data,
    keys ? process.env[keys.id] : undefined,
  )?.customClient;
  return { name, data: client ? { client: { id: client.id } } : {} };
};
