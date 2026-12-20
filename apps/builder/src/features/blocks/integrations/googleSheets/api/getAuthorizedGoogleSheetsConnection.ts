import { createHash } from "node:crypto";
import { ORPCError } from "@orpc/server";
import prisma from "@typebot.io/prisma";
import type { User } from "@typebot.io/user/schemas";
import { isAdminWriteWorkspaceForbidden } from "@/features/workspace/helpers/isAdminWriteWorkspaceForbidden";

export const getAuthorizedGoogleSheetsConnection = async ({
  credentialsId,
  workspaceId,
  user,
  db = prisma,
}: {
  credentialsId: string;
  workspaceId: string;
  user: Pick<User, "id" | "email">;
  db?: Pick<typeof prisma, "credentials">;
}) => {
  const row = await db.credentials.findFirst({
    where: { id: credentialsId, workspaceId, type: "google sheets" },
    select: {
      id: true,
      workspaceId: true,
      type: true,
      name: true,
      iv: true,
      data: true,
      refreshReservationId: true,
      workspace: {
        select: { members: { select: { userId: true, role: true } } },
      },
    },
  });
  // MySQL may match case variants of IDs under a case-insensitive collation.
  if (
    !row ||
    row.id !== credentialsId ||
    row.workspaceId !== workspaceId ||
    row.type !== "google sheets" ||
    isAdminWriteWorkspaceForbidden(row.workspace, user)
  )
    throw new ORPCError("NOT_FOUND", {
      message: "Sheets connection not found",
    });

  const snapshotHash = createHash("sha256")
    .update(
      JSON.stringify([row.name, row.iv, row.data, row.refreshReservationId]),
    )
    .digest("base64url");
  return {
    snapshotHash,
    name: row.name,
    data: row.data,
    iv: row.iv,
  };
};
