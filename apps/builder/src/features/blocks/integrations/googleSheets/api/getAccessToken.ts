import { TRPCError } from "@trpc/server";
import { getGoogleSheetsAccessToken } from "@typebot.io/credentials/getGoogleSheetsAccessToken";
import prisma from "@typebot.io/prisma";
import { z } from "@typebot.io/zod";
import { isWriteWorkspaceForbidden } from "@/features/workspace/helpers/isWriteWorkspaceForbidden";
import { authenticatedProcedure } from "@/helpers/server/trpc";

export const getAccessToken = authenticatedProcedure
  .input(
    z.object({
      workspaceId: z.string(),
      credentialsId: z.string(),
    }),
  )
  .query(async ({ input: { workspaceId, credentialsId }, ctx: { user } }) => {
    const workspace = await prisma.workspace.findFirst({
      where: {
        id: workspaceId,
      },
      select: {
        id: true,
        members: { select: { userId: true, role: true } },
        credentials: {
          where: {
            id: credentialsId,
            type: "google sheets",
          },
          select: {
            data: true,
            iv: true,
            type: true,
            workspaceId: true,
          },
        },
      },
    });
    if (!workspace || isWriteWorkspaceForbidden(workspace, user))
      throw new TRPCError({
        code: "NOT_FOUND",
        message: "Workspace not found",
      });

    const credentials = workspace.credentials[0];
    if (!credentials)
      throw new TRPCError({
        code: "NOT_FOUND",
        message: "Credentials not found",
      });
    try {
      return {
        accessToken: await getGoogleSheetsAccessToken(
          credentialsId,
          credentials,
        ),
      };
    } catch {
      throw new TRPCError({
        code: "BAD_REQUEST",
        message:
          "Check the Sheets connection and reconnect if access has expired.",
      });
    }
  });
