import { ORPCError } from "@orpc/server";
import prisma from "@typebot.io/prisma";
import type { User } from "@typebot.io/user/schemas";
import { z } from "zod";
import { isWriteWorkspaceForbidden } from "@/features/workspace/helpers/isWriteWorkspaceForbidden";
import { exchangeOAuthCode } from "./exchangeOAuthCode";

export const updateOAuthCredentialsInputSchema = z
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
  );

export const handleUpdateOAuthCredentials = async ({
  input,
  context: { user },
}: {
  input: z.infer<typeof updateOAuthCredentialsInputSchema>;
  context: { user: Pick<User, "id"> };
}) => {
  if (input.scope !== "user") {
    const workspace = await prisma.workspace.findFirst({
      where: {
        id: input.workspaceId,
      },
      select: { id: true, members: { select: { userId: true, role: true } } },
    });
    if (!workspace || isWriteWorkspaceForbidden(workspace, user))
      throw new ORPCError("NOT_FOUND", { message: "Workspace not found" });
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
    throw new ORPCError("NOT_FOUND", {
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
          where: { ...where, workspaceId: input.workspaceId, iv: existing.iv },
          data,
        });
  if (!count)
    throw new ORPCError("NOT_FOUND", {
      message: "Credentials not found or changed. Reload and try again.",
    });
  return { credentialsId: input.credentialsId };
};
