import { ORPCError } from "@orpc/server";
import { encrypt } from "@typebot.io/credentials/encrypt";
import prisma from "@typebot.io/prisma";
import type { User } from "@typebot.io/user/schemas";
import { z } from "zod";
import { isWriteWorkspaceForbidden } from "@/features/workspace/helpers/isWriteWorkspaceForbidden";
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

export const createOAuthCredentialsInputSchema = z.discriminatedUnion("scope", [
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
]);

export const handleCreateOAuthCredentials = async ({
  input,
  context: { user },
}: {
  input: z.infer<typeof createOAuthCredentialsInputSchema>;
  context: { user: Pick<User, "id"> };
}) => {
  if (input.scope === "workspace") {
    const workspace = await prisma.workspace.findFirst({
      where: {
        id: input.workspaceId,
      },
      select: { id: true, members: { select: { userId: true, role: true } } },
    });
    if (!workspace || isWriteWorkspaceForbidden(workspace, user))
      throw new ORPCError("NOT_FOUND", { message: "Workspace not found" });
  }
  const { encryptedData, iv } = await encrypt(await exchangeOAuthCode(input));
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
};
