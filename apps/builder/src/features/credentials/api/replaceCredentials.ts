import { ORPCError } from "@orpc/server";
import { decrypt } from "@typebot.io/credentials/decrypt";
import { encrypt } from "@typebot.io/credentials/encrypt";
import { env } from "@typebot.io/env";
import prisma from "@typebot.io/prisma";
import type { User } from "@typebot.io/user/schemas";
import { isAdminWriteWorkspaceForbidden } from "@/features/workspace/helpers/isAdminWriteWorkspaceForbidden";
import { getCredentialsVersion } from "./getCredentialsVersion";

export const replaceCredentials = async ({
  input,
  user,
  type,
  verifyAndBuildReplacement,
}: {
  input: { credentialsId: string; version: string } & (
    | { scope: "user" }
    | { scope?: "workspace"; workspaceId: string }
  );
  user: Pick<User, "id" | "email">;
  type: "gmail" | "whatsApp";
  verifyAndBuildReplacement: (existing: {
    name: string;
    data: object;
  }) => Promise<{
    name: string;
    data: object;
    subscribeToWebhook?: () => Promise<void>;
  }>;
}) => {
  const { credentialsId: id } = input;
  const readAuthorizedCredentialsAtVersion = async (
    db: Pick<typeof prisma, "workspace" | "credentials" | "userCredentials">,
  ) => {
    if (input.scope !== "user") {
      const workspace = await db.workspace.findFirst({
        where: { id: input.workspaceId },
        select: { id: true, members: { select: { userId: true, role: true } } },
      });
      if (
        workspace?.id !== input.workspaceId ||
        isAdminWriteWorkspaceForbidden(workspace, user)
      )
        throw new ORPCError("NOT_FOUND", { message: "Workspace not found" });
    }
    const row =
      input.scope === "user"
        ? await db.userCredentials.findFirst({
            where: { id, type, userId: user.id },
          })
        : await db.credentials.findFirst({
            where: { id, type, workspaceId: input.workspaceId },
          });
    if (
      !row ||
      row.id !== id ||
      row.type !== type ||
      ("userId" in row
        ? row.userId !== user.id
        : input.scope === "user" || row.workspaceId !== input.workspaceId)
    )
      throw new ORPCError("NOT_FOUND", { message: "Credentials not found" });
    if (getCredentialsVersion(row) !== input.version)
      throw new ORPCError("CONFLICT", {
        message: "The connection changed. Reopen it and try again.",
      });
    return row;
  };
  const existing = await readAuthorizedCredentialsAtVersion(prisma);
  const next = await verifyAndBuildReplacement({
    name: existing.name,
    data: await decrypt(existing.data, existing.iv),
  });
  const { encryptedData, iv } = await encrypt(next.data);
  const data = {
    name: next.name,
    data: encryptedData,
    iv,
    refreshReservationId: null,
  };

  // Validate credentials without locks. An explicit WABA subscription must wait
  // until the final access check and update succeed, while both rows are locked.
  await prisma.$transaction(async (tx) => {
    const mysql = env.DATABASE_URL?.startsWith("mysql://");
    if (input.scope === "user") {
      if (mysql)
        await tx.$queryRaw`SELECT id FROM UserCredentials WHERE id=${id} AND userId=${user.id} FOR UPDATE`;
      else
        await tx.$queryRaw`SELECT id FROM "UserCredentials" WHERE id=${id} AND "userId"=${user.id} FOR UPDATE`;
      await readAuthorizedCredentialsAtVersion(tx);
      await tx.userCredentials.update({
        where: { id, type, userId: user.id },
        data,
      });
    } else {
      const { workspaceId } = input;
      const locked = mysql
        ? await tx.$queryRaw<
            unknown[]
          >`SELECT c.id FROM Credentials c JOIN MemberInWorkspace m ON c.workspaceId=m.workspaceId
          WHERE c.id=${id} AND m.userId=${user.id} AND c.workspaceId=${workspaceId} FOR UPDATE`
        : await tx.$queryRaw<
            unknown[]
          >`SELECT c.id FROM "Credentials" c JOIN "MemberInWorkspace" m ON c."workspaceId"=m."workspaceId"
          WHERE c.id=${id} AND m."userId"=${user.id} AND c."workspaceId"=${workspaceId} FOR UPDATE`;
      if (locked.length !== 1)
        throw new ORPCError("NOT_FOUND", { message: "Credentials not found" });
      await readAuthorizedCredentialsAtVersion(tx);
      await tx.credentials.update({ where: { id, type, workspaceId }, data });
    }
    await next.subscribeToWebhook?.();
  });
  return { credentialsId: id };
};
