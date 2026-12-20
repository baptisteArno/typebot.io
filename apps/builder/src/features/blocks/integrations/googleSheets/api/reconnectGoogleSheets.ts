import { decrypt } from "@typebot.io/credentials/decrypt";
import { encrypt } from "@typebot.io/credentials/encrypt";
import { env } from "@typebot.io/env";
import prisma from "@typebot.io/prisma";
import type { User } from "@typebot.io/user/schemas";
import type { GoogleSheetsReconnectResult } from "../googleSheetsReconnectResult";
import { exchangeGoogleSheetsCode } from "./exchangeGoogleSheetsCode";
import { getAuthorizedGoogleSheetsConnection } from "./getAuthorizedGoogleSheetsConnection";

export const reconnectGoogleSheets = async ({
  workspaceId,
  credentialsId,
  snapshotHash,
  user,
  code,
}: {
  workspaceId: string;
  credentialsId: string;
  snapshotHash: string;
  user: Pick<User, "id" | "email">;
  code: string;
}): Promise<GoogleSheetsReconnectResult> => {
  const target = { workspaceId, credentialsId, user };
  const existing = await getAuthorizedGoogleSheetsConnection(target);
  if (existing.snapshotHash !== snapshotHash) return "connection-changed";
  const previous = await decrypt(existing.data, existing.iv);
  const { email, verified, data } = await exchangeGoogleSheetsCode(code);
  if (!verified || !data.googleSubject || !data.refresh_token) return "failed";
  if (
    email.toLowerCase() !== existing.name.toLowerCase() ||
    ("googleSubject" in previous &&
      previous.googleSubject !== data.googleSubject)
  )
    return "original-account-required";
  const { encryptedData, iv } = await encrypt(data);
  return prisma.$transaction(
    async (tx): Promise<GoogleSheetsReconnectResult> => {
      // Lock both rows before the transaction's first consistent read.
      const locked = env.DATABASE_URL?.startsWith("mysql://")
        ? await tx.$queryRaw<
            unknown[]
          >`SELECT c.id FROM Credentials c JOIN MemberInWorkspace m ON c.workspaceId=m.workspaceId
        WHERE c.id=${credentialsId} AND m.userId=${user.id} AND c.workspaceId=${workspaceId} FOR UPDATE`
        : await tx.$queryRaw<
            unknown[]
          >`SELECT c.id FROM "Credentials" c JOIN "MemberInWorkspace" m ON c."workspaceId"=m."workspaceId"
        WHERE c.id=${credentialsId} AND m."userId"=${user.id} AND c."workspaceId"=${workspaceId} FOR UPDATE`;
      if (locked.length !== 1) return "connection-changed";
      const current = await getAuthorizedGoogleSheetsConnection({
        ...target,
        db: tx,
      });
      if (current.snapshotHash !== snapshotHash) return "connection-changed";
      await tx.credentials.update({
        where: { id: credentialsId, workspaceId, type: "google sheets" },
        data: { data: encryptedData, iv, refreshReservationId: null },
      });
      return "connected";
    },
  );
};
