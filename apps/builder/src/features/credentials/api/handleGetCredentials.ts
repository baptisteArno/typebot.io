import { ORPCError } from "@orpc/server";
import { decrypt } from "@typebot.io/credentials/decrypt";
import { googleAccountSchema } from "@typebot.io/credentials/googleAccountSchema";
import { parseOAuthClient } from "@typebot.io/credentials/parseOAuthClient";
import { whatsAppCredentialsDataSchema } from "@typebot.io/credentials/schemas";
import { forgedBlocks } from "@typebot.io/forge-repository/definitions";
import prisma from "@typebot.io/prisma";
import type { User } from "@typebot.io/user/schemas";
import { z } from "zod";
import { isAdminWriteWorkspaceForbidden } from "@/features/workspace/helpers/isAdminWriteWorkspaceForbidden";
import { isWriteWorkspaceForbidden } from "@/features/workspace/helpers/isWriteWorkspaceForbidden";
import {
  gmailConnectionSchema,
  whatsAppConnectionSchema,
} from "../connectionSchemas";
import { getCredentialsVersion } from "./getCredentialsVersion";

export const getCredentialsInputSchema = z.discriminatedUnion("scope", [
  z.object({
    scope: z.literal("workspace"),
    workspaceId: z.string(),
    credentialsId: z.string(),
  }),
  z.object({
    scope: z.literal("user"),
    credentialsId: z.string(),
  }),
]);

export const handleGetCredentials = async ({
  input,
  context: { user },
}: {
  input: z.infer<typeof getCredentialsInputSchema>;
  context: { user: Pick<User, "id" | "email"> };
}) => {
  if (input.scope === "user") {
    const credentials = await prisma.userCredentials.findFirst({
      where: {
        id: input.credentialsId,
        userId: user.id,
      },
    });
    if (!credentials)
      throw new ORPCError("NOT_FOUND", { message: "Credentials not found" });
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
    throw new ORPCError("NOT_FOUND", { message: "Workspace not found" });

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

  if (
    !credentials ||
    ((credentials.type === "gmail" || credentials.type === "whatsApp") &&
      isAdminWriteWorkspaceForbidden(workspace, user))
  )
    throw new ORPCError("NOT_FOUND", { message: "Credentials not found" });

  return getEditableCredentials(credentials);
};

const getEditableCredentials = async (credentials: {
  name: string;
  type: string;
  data: string;
  iv: string;
}) => {
  const { name, type } = credentials;
  if (type === "google sheets") return { name, data: {} };
  const data = await decrypt(credentials.data, credentials.iv);
  if (type === "whatsApp") {
    const current = whatsAppCredentialsDataSchema.parse(data);
    const version = getCredentialsVersion(credentials);
    return {
      name,
      data: whatsAppConnectionSchema.parse(
        current.provider === "360dialog"
          ? {
              version,
              provider: "360dialog",
              hasSecret: !!current.webhookSecret,
            }
          : {
              version,
              provider: "meta",
              hasSecret: !!current.appSecret,
              wabaId: current.wabaId,
            },
      ),
    };
  }
  if (type !== "gmail") return { name, data };
  const email =
    "googleAccount" in data
      ? googleAccountSchema.parse(data.googleAccount).email
      : undefined;
  const auth = forgedBlocks.gmail.auth;
  const keys = auth?.type === "oauth" && auth.defaultClientEnvKeys;
  const client = parseOAuthClient(
    data,
    keys ? process.env[keys.id] : undefined,
  )?.customClient;
  return {
    name,
    data: gmailConnectionSchema.parse({
      version: getCredentialsVersion(credentials),
      email,
      client: client ? { id: client.id } : undefined,
    }),
  };
};
