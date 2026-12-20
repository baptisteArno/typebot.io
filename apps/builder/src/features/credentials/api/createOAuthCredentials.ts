import { TRPCError } from "@trpc/server";
import prisma from "@typebot.io/prisma";
import { z } from "@typebot.io/zod";
import { isWriteWorkspaceForbidden } from "@/features/workspace/helpers/isWriteWorkspaceForbidden";
import { authenticatedProcedure } from "@/helpers/server/trpc";
import { exchangeOAuthCode } from "./exchangeOAuthCode";

const commonInput = z.object({
  name: z.string(),
  blockType: z.string(),
  code: z.string(),
  customClient: z
    .object({
      id: z.string().trim().min(1),
      secret: z.string().trim().min(1),
    })
    .optional(),
});

export const createOAuthCredentials = authenticatedProcedure
  .input(
    z.discriminatedUnion("scope", [
      z
        .object({
          scope: z.literal("workspace"),
          workspaceId: z.string(),
        })
        .merge(commonInput),
      z
        .object({
          scope: z.literal("user"),
        })
        .merge(commonInput),
    ]),
  )
  .output(
    z.object({
      credentialsId: z.string(),
    }),
  )
  .mutation(async ({ input, ctx: { user } }) => {
    if (input.scope === "workspace") {
      const workspace = await prisma.workspace.findFirst({
        where: {
          id: input.workspaceId,
        },
        select: { id: true, members: { select: { userId: true, role: true } } },
      });
      if (!workspace || isWriteWorkspaceForbidden(workspace, user))
        throw new TRPCError({
          code: "NOT_FOUND",
          message: "Workspace not found",
        });
    }
    const { encryptedData, iv } = await exchangeOAuthCode(input);
    if (input.scope === "user") {
      const createdCredentials = await prisma.userCredentials.create({
        data: {
          name: input.name,
          type: input.blockType,
          userId: user.id,
          data: encryptedData,
          iv,
        },
        select: {
          id: true,
        },
      });

      return { credentialsId: createdCredentials.id };
    }
    const createdCredentials = await prisma.credentials.create({
      data: {
        name: input.name,
        type: input.blockType,
        workspaceId: input.workspaceId,
        data: encryptedData,
        iv,
      },
      select: {
        id: true,
      },
    });

    return { credentialsId: createdCredentials.id };
  });
