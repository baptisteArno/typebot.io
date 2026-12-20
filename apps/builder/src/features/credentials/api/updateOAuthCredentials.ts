import { TRPCError } from "@trpc/server";
import prisma from "@typebot.io/prisma";
import { z } from "@typebot.io/zod";
import { isWriteWorkspaceForbidden } from "@/features/workspace/helpers/isWriteWorkspaceForbidden";
import { authenticatedProcedure } from "@/helpers/server/trpc";
import { exchangeOAuthCode } from "./exchangeOAuthCode";

export const updateOAuthCredentials = authenticatedProcedure
  .input(
    z
      .object({
        name: z.string(),
        blockType: z.string(),
        customClient: z
          .object({
            id: z.string().trim().min(1),
            secret: z.string().trim().min(1),
          })
          .optional(),
        credentialsId: z.string(),
        code: z.string(),
      })
      .and(
        z.union([
          z.object({ scope: z.literal("user") }),
          z.object({
            scope: z.literal("workspace").optional(),
            workspaceId: z.string(),
          }),
        ]),
      ),
  )
  .output(
    z.object({
      credentialsId: z.string(),
    }),
  )
  .mutation(async ({ input, ctx: { user } }) => {
    if (input.scope !== "user") {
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
    const where = { id: input.credentialsId, type: input.blockType };
    const existing =
      input.scope === "user"
        ? await prisma.userCredentials.findFirst({
            where: { ...where, userId: user.id },
            select: { iv: true },
          })
        : await prisma.credentials.findFirst({
            where: { ...where, workspaceId: input.workspaceId },
            select: { iv: true },
          });
    if (!existing)
      throw new TRPCError({
        code: "NOT_FOUND",
        message: "Credentials not found or changed. Reload and try again.",
      });

    const { encryptedData, iv } = await exchangeOAuthCode(input);
    const data = {
      name: input.name,
      data: encryptedData,
      iv,
      refreshReservationId: null,
    };
    const { count } =
      input.scope === "user"
        ? await prisma.userCredentials.updateMany({
            where: { ...where, userId: user.id, iv: existing.iv },
            data,
          })
        : await prisma.credentials.updateMany({
            where: {
              ...where,
              workspaceId: input.workspaceId,
              iv: existing.iv,
            },
            data,
          });
    if (!count)
      throw new TRPCError({
        code: "NOT_FOUND",
        message: "Credentials not found or changed. Reload and try again.",
      });
    return { credentialsId: input.credentialsId };
  });
