import { Prisma } from "@prisma/client";
import { postgresTable } from "@typebot.io/prisma/postgresTable";

// A batch keeps its workspace locked, and chats waiting more than 5 seconds for
// that lock fail to save their answers.
export const ARCHIVE_BATCH_SIZE = 25;
const CHILD_BATCH_SIZE = 5000;

export const archiveResults = async (
  tx: Prisma.TransactionClient,
  typebotId: string,
  ids: string[] | "all",
  cutoff?: Date,
) => {
  const active = {
    typebotId,
    createdAt: cutoff && { lt: cutoff },
    OR: [{ isArchived: false }, { isArchived: null }],
  };
  const batch =
    ids === "all"
      ? await findAnyActiveResults(tx, typebotId, cutoff)
      : await tx.result.findMany({
          where: { ...active, id: { in: ids } },
          select: { id: true, lastChatSessionId: true },
          take: ARCHIVE_BATCH_SIZE,
        });
  const resultIds = batch.map(({ id }) => id);
  if (!resultIds.length) return { resultIds, hasMore: false };

  // One result alone can exceed the limits of a transaction. Commit a full
  // child batch before continuing with the same results.
  for (const table of [
    "Log",
    "Answer",
    "AnswerV2",
    "VisitedEdge",
    "SetVariableHistoryItem",
  ] as const) {
    const deleted = await deleteChildBatch(tx, table, resultIds);
    if (deleted === CHILD_BATCH_SIZE) return { resultIds: [], hasMore: true };
  }

  const { count } = await tx.result.updateMany({
    where: { ...active, id: { in: resultIds } },
    data: { isArchived: true, variables: [] },
  });
  if (count !== resultIds.length) throw new Error("Result set changed");

  // A WhatsApp session ID can already be in use by a different conversation.
  const sessions = batch.flatMap(({ id, lastChatSessionId }) =>
    lastChatSessionId ? [{ resultId: id, id: lastChatSessionId }] : [],
  );
  if (sessions.length) {
    if (process.env.DATABASE_URL?.startsWith("mysql://")) {
      await tx.$executeRaw`DELETE FROM ChatSession
        WHERE id IN (${Prisma.join(sessions.map((s) => s.id))})
        AND JSON_UNQUOTE(JSON_EXTRACT(state, '$.typebotsQueue[0].resultId')) IN (${Prisma.join(resultIds)})`;
    } else {
      await tx.$executeRaw`DELETE FROM ${postgresTable("ChatSession")}
        WHERE id IN (${Prisma.join(sessions.map((s) => s.id))})
        AND state #>> '{typebotsQueue,0,resultId}' IN (${Prisma.join(resultIds)})`;
    }
  }
  return { resultIds, hasMore: resultIds.length === ARCHIVE_BATCH_SIZE };
};

// Prisma's deleteMany({ limit }) first selects every matching key on MySQL, and
// PostgreSQL has no DELETE ... LIMIT.
const deleteChildBatch = (
  tx: Prisma.TransactionClient,
  table: Parameters<typeof postgresTable>[0],
  resultIds: string[],
) => {
  const ids = Prisma.join(resultIds);
  if (process.env.DATABASE_URL?.startsWith("mysql://"))
    return tx.$executeRaw`DELETE FROM ${Prisma.raw(table)}
      WHERE resultId IN (${ids}) LIMIT ${CHILD_BATCH_SIZE}`;
  return tx.$executeRaw`DELETE FROM ${postgresTable(table)} WHERE ctid IN (
    SELECT ctid FROM ${postgresTable(table)}
    WHERE "resultId" IN (${ids}) LIMIT ${CHILD_BATCH_SIZE})`;
};

// Prisma orders a limited query by ID, which makes the database read and sort
// every remaining result of the bot for each batch.
const findAnyActiveResults = (
  tx: Prisma.TransactionClient,
  typebotId: string,
  cutoff?: Date,
) => {
  type Row = { id: string; lastChatSessionId: string | null };
  if (process.env.DATABASE_URL?.startsWith("mysql://"))
    return tx.$queryRaw<Row[]>`SELECT id, lastChatSessionId FROM Result
      WHERE typebotId = ${typebotId}
      AND (isArchived = false OR isArchived IS NULL)
      ${cutoff ? Prisma.sql`AND createdAt < ${cutoff}` : Prisma.empty}
      LIMIT ${ARCHIVE_BATCH_SIZE}`;
  return tx.$queryRaw<
    Row[]
  >`SELECT id, "lastChatSessionId" FROM ${postgresTable("Result")}
    WHERE "typebotId" = ${typebotId}
    AND ("isArchived" = false OR "isArchived" IS NULL)
    ${cutoff ? Prisma.sql`AND "createdAt" < ${cutoff}` : Prisma.empty}
    LIMIT ${ARCHIVE_BATCH_SIZE}`;
};
