import { ORPCError } from "@orpc/server";
import { RejectedRequestORPCError } from "@typebot.io/config/orpc/RejectedRequestORPCError";
import {
  getGoogleSheetsAccessToken,
  SheetsReconnectRequired,
} from "@typebot.io/credentials/getGoogleSheetsAccessToken";
import prisma from "@typebot.io/prisma";
import type { User } from "@typebot.io/user/schemas";
import { z } from "zod";
import { isWriteWorkspaceForbidden } from "@/features/workspace/helpers/isWriteWorkspaceForbidden";

export const getAccessTokenInputSchema = z.object({
  workspaceId: z.string(),
  credentialsId: z.string(),
});

export const handleGetAccessToken = async ({
  input: { workspaceId, credentialsId },
  context: { user },
}: {
  input: z.infer<typeof getAccessTokenInputSchema>;
  context: { user: Pick<User, "id" | "email"> };
}) => {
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
          type: true,
          workspaceId: true,
          iv: true,
        },
      },
    },
  });
  if (!workspace || isWriteWorkspaceForbidden(workspace, user))
    throw new ORPCError("NOT_FOUND", { message: "Workspace not found" });

  const credentials = workspace.credentials[0];
  if (!credentials)
    throw new ORPCError("NOT_FOUND", { message: "Credentials not found" });
  try {
    return {
      accessToken: await getGoogleSheetsAccessToken(credentialsId, credentials),
    };
  } catch (error) {
    throw new RejectedRequestORPCError("BAD_REQUEST", {
      message:
        error instanceof SheetsReconnectRequired
          ? "Google Sheets access has expired. Reconnect your Google account."
          : "Google Sheets is unavailable. Retry shortly or check your connection.",
    });
  }
};
