import { ORPCError } from "@orpc/server";
import { RejectedRequestORPCError } from "@typebot.io/config/orpc/RejectedRequestORPCError";
import { encrypt } from "@typebot.io/credentials/encrypt";
import {
  googleSheetsCredentialsSchema,
  smtpCredentialsSchema,
  stripeCredentialsSchema,
  whatsAppCredentialsSchema,
} from "@typebot.io/credentials/schemas";
import { forgedCredentialsSchemas } from "@typebot.io/forge-repository/credentials";
import prisma from "@typebot.io/prisma";
import type { User } from "@typebot.io/user/schemas";
import { z } from "zod";
import { isWriteWorkspaceForbidden } from "@/features/workspace/helpers/isWriteWorkspaceForbidden";

const inputShape = {
  name: true,
  data: true,
  type: true,
} as const;

const credentialsUpdateSchema = z
  .discriminatedUnion("type", [
    stripeCredentialsSchema.pick(inputShape),
    smtpCredentialsSchema.pick(inputShape),
    googleSheetsCredentialsSchema.pick(inputShape),
    whatsAppCredentialsSchema.pick(inputShape),
    ...Object.values(forgedCredentialsSchemas).map((schema) =>
      schema.pick(inputShape),
    ),
  ])
  .refine(({ type }) => type !== "gmail" && type !== "whatsApp", {
    message: "Reopen this connection in settings to update it.",
  });

export const updateCredentialsInputSchema = z.discriminatedUnion("scope", [
  z.object({
    scope: z.literal("workspace"),
    credentialsId: z.string(),
    credentials: credentialsUpdateSchema.refine(
      (credentials) => credentials.type !== "google sheets",
      { message: "Reconnect Google Sheets in workspace settings." },
    ),
    workspaceId: z.string(),
  }),
  z.object({
    scope: z.literal("user"),
    credentialsId: z.string(),
    credentials: credentialsUpdateSchema,
  }),
]);

export const handleUpdateCredentials = async ({
  input,
  context: { user },
}: {
  input: z.infer<typeof updateCredentialsInputSchema>;
  context: { user: Pick<User, "id"> };
}) => {
  if (input.scope === "user") {
    const { encryptedData, iv } = await encrypt(input.credentials.data);
    const { count } = await prisma.userCredentials.updateMany({
      where: {
        id: input.credentialsId,
        type: input.credentials.type,
        userId: user.id,
      },
      data: {
        name: input.credentials.name,
        refreshReservationId: null,
        data: encryptedData,
        iv,
      },
    });
    if (count === 0)
      throw new RejectedRequestORPCError("NOT_FOUND", {
        message: "Credentials not found",
      });
    return { credentialsId: input.credentialsId };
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
    throw new ORPCError("NOT_FOUND", { message: "Workspace not found" });

  const { encryptedData, iv } = await encrypt(input.credentials.data);
  const { count } = await prisma.credentials.updateMany({
    where: {
      id: input.credentialsId,
      type: input.credentials.type,
      workspaceId: input.workspaceId,
    },
    data: {
      name: input.credentials.name,
      refreshReservationId: null,
      data: encryptedData,
      iv,
    },
  });
  if (count === 0)
    throw new RejectedRequestORPCError("NOT_FOUND", {
      message: "Credentials not found",
    });
  return { credentialsId: input.credentialsId };
};
