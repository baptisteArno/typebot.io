import { ORPCError } from "@orpc/server";
import type { Prisma } from "@prisma/client";
import prisma from "@typebot.io/prisma";
import { postgresTable } from "@typebot.io/prisma/postgresTable";
import { retryTransaction } from "@typebot.io/prisma/retryTransaction";

type Transaction = Prisma.TransactionClient;

// MySQL has no foreign keys here. Share locks let concurrent chats proceed
// while preventing deletion between checking the parent and writing the child.
export const withResultWrite = <A>(
  parent: { typebotId: string } | { resultId: string },
  write: (tx: Transaction) => Promise<A>,
  transaction?: Transaction,
) => {
  const mysql = process.env.DATABASE_URL?.startsWith("mysql://");
  const run = async (tx: Transaction) => {
    const rows = !mysql
      ? await lockPostgresParent(tx, parent)
      : "typebotId" in parent
        ? await tx.$queryRaw<{ id: string }[]>`
        SELECT t.id FROM Typebot t JOIN Workspace w ON t.workspaceId = w.id
        WHERE t.id = ${parent.typebotId} AND NOT t.isArchived AND w.isSuspended = false FOR SHARE
      `
        : await tx.$queryRaw<{ id: string }[]>`
        SELECT r.id FROM Result r JOIN Typebot t ON r.typebotId = t.id
        JOIN Workspace w ON t.workspaceId = w.id
        WHERE r.id = ${parent.resultId} AND NOT t.isArchived AND r.isArchived IS NOT TRUE AND w.isSuspended = false FOR SHARE
      `;
    if (!rows.length)
      throw new ORPCError("NOT_FOUND", { message: "Session not found." });
    return write(tx);
  };
  return transaction
    ? run(transaction)
    : retryTransaction(() => prisma.$transaction(run));
};

const lockPostgresParent = (
  tx: Transaction,
  parent: { typebotId: string } | { resultId: string },
) => {
  return "typebotId" in parent
    ? tx.$queryRaw<{ id: string }[]>`
        SELECT t.id FROM ${postgresTable("Typebot")} t JOIN ${postgresTable("Workspace")} w ON t."workspaceId" = w.id
        WHERE t.id = ${parent.typebotId} AND NOT t."isArchived" AND NOT w."isSuspended" FOR SHARE`
    : tx.$queryRaw<{ id: string }[]>`
        SELECT r.id FROM ${postgresTable("Result")} r JOIN ${postgresTable("Typebot")} t ON r."typebotId" = t.id
        JOIN ${postgresTable("Workspace")} w ON t."workspaceId" = w.id
        WHERE r.id = ${parent.resultId} AND r."isArchived" IS NOT TRUE
          AND NOT t."isArchived" AND NOT w."isSuspended" FOR SHARE`;
};
