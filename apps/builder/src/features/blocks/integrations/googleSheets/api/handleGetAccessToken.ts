import { ORPCError } from "@orpc/server";
import { RejectedRequestORPCError } from "@typebot.io/config/orpc/RejectedRequestORPCError";
import { decrypt } from "@typebot.io/credentials/decrypt";
import type { GoogleSheetsCredentials } from "@typebot.io/credentials/schemas";
import { env } from "@typebot.io/env";
import prisma from "@typebot.io/prisma";
import type { User } from "@typebot.io/user/schemas";
import { gaxios, OAuth2Client } from "google-auth-library";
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
        },
        select: {
          data: true,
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
  const decryptedCredentials = (await decrypt(
    credentials.data,
    credentials.iv,
  )) as GoogleSheetsCredentials["data"];

  const client = new OAuth2Client({
    clientId: env.GOOGLE_SHEETS_CLIENT_ID,
    clientSecret: env.GOOGLE_SHEETS_CLIENT_SECRET,
    redirectUri: `${env.NEXTAUTH_URL}/api/credentials/google-sheets/callback`,
  });

  client.setCredentials(decryptedCredentials);

  const { token } = await client.getAccessToken().catch((err) => {
    if (!decryptedCredentials.refresh_token || isRevokedRefreshTokenError(err))
      throw new RejectedRequestORPCError("BAD_REQUEST", {
        message:
          "Google Sheets access has expired. Reconnect your Google account.",
        cause: err,
      });
    throw err;
  });

  return { accessToken: token };
};

const isRevokedRefreshTokenError = (err: unknown) =>
  err instanceof gaxios.GaxiosError &&
  isRecord(err.response?.data) &&
  err.response.data.error === "invalid_grant";

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null;
