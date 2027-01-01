import type { Prisma } from "./types";

// Take this lock before the first read so MySQL's repeatable-read snapshot
// includes any revocation committed while we waited for the workspace.
export const lockWorkspace = async (
  tx: Prisma.Prisma.TransactionClient,
  workspaceId: string,
) => {
  if (process.env.DATABASE_URL?.startsWith("mysql://")) {
    const rows = await tx.$queryRaw<
      { id: string }[]
    >`SELECT id FROM Workspace WHERE id = ${workspaceId} FOR UPDATE`;
    return rows.length > 0;
  }
  // Prisma applies the PostgreSQL schema selected by the connection URL.
  const { count } = await tx.workspace.updateMany({
    where: { id: workspaceId },
    data: { id: workspaceId },
  });
  return count > 0;
};
