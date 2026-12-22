import { Prisma } from "@prisma/client";
import { postgresTable } from "@typebot.io/prisma/postgresTable";

export const archiveResults = async (
  tx: Prisma.TransactionClient,
  typebotId: string,
  ids?: string[],
  cutoff?: Date,
) => {
  const active = {
    typebotId,
    createdAt: cutoff && { lt: cutoff },
    OR: [{ isArchived: false }, { isArchived: null }],
  };
  const batch = await tx.result.findMany({
    where: { ...active, id: ids && { in: ids } },
    select: { id: true, lastChatSessionId: true },
    take: 100,
  });
  const resultIds = batch.map(({ id }) => id);
  if (!resultIds.length) return resultIds;

  const { count } = await tx.result.updateMany({
    where: { ...active, id: { in: resultIds } },
    data: { isArchived: true, variables: [] },
  });
  if (count !== resultIds.length) throw new Error("Result set changed");

  if (process.env.DATABASE_URL?.startsWith("mysql://")) {
    // Prisma relation emulation selects every child ID before deleteMany.
    // Even a single result can exceed the server's row limit.
    const ids = Prisma.join(resultIds);
    for (const table of [
      Prisma.sql`Log`,
      Prisma.sql`Answer`,
      Prisma.sql`AnswerV2`,
      Prisma.sql`VisitedEdge`,
      Prisma.sql`SetVariableHistoryItem`,
    ]) {
      let count: number;
      do {
        count =
          await tx.$executeRaw`DELETE FROM ${table} WHERE resultId IN (${ids}) LIMIT 5000`;
      } while (count === 5000);
    }
  } else {
    const where = { resultId: { in: resultIds } };
    await tx.log.deleteMany({ where });
    await tx.answer.deleteMany({ where });
    await tx.answerV2.deleteMany({ where });
    await tx.visitedEdge.deleteMany({ where });
    await tx.setVariableHistoryItem.deleteMany({ where });
  }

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
  return resultIds;
};
