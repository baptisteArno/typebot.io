import { ORPCError } from "@orpc/server";
import prisma from "@typebot.io/prisma";
import type { Prisma } from "@typebot.io/prisma/types";

type Transaction = Prisma.Prisma.TransactionClient;

// MySQL has no foreign keys here. Share locks let concurrent chats proceed
// while preventing deletion between checking the parent and writing the child.
export const withResultWrite = <A>(
  parent: { typebotId: string } | { resultId: string },
  write: (tx: Transaction) => Promise<A>,
  transaction?: Transaction,
) => {
  if (!process.env.DATABASE_URL?.startsWith("mysql://"))
    return write(transaction ?? prisma);
  const run = async (tx: Transaction) => {
    const rows =
      "typebotId" in parent
        ? await tx.$queryRaw<{ id: string }[]>`
        SELECT t.id FROM Typebot t JOIN Workspace w ON t.workspaceId = w.id
        WHERE t.id = ${parent.typebotId} AND w.isSuspended = false FOR SHARE
      `
        : await tx.$queryRaw<{ id: string }[]>`
        SELECT r.id FROM Result r JOIN Typebot t ON r.typebotId = t.id
        JOIN Workspace w ON t.workspaceId = w.id
        WHERE r.id = ${parent.resultId} AND w.isSuspended = false FOR SHARE
      `;
    if (!rows.length)
      throw new ORPCError("NOT_FOUND", { message: "Session not found." });
    return write(tx);
  };
  return transaction ? run(transaction) : prisma.$transaction(run);
};
