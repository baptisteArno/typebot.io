import { type PendingWorkspaceCleanup, Prisma } from "@prisma/client";
import prisma from "@typebot.io/prisma";
import { lockWorkspace } from "@typebot.io/prisma/lockWorkspace";
import { queueSubscriptionCancellation } from "../application/queueSubscriptionCancellation";

const RESULT_BATCH_SIZE = 2000;
const CHILD_BATCH_SIZE = 5000;

export const purgeWorkspace = async ({
  workspaceId,
  workflowId,
  requestedById,
}: Pick<
  PendingWorkspaceCleanup,
  "workspaceId" | "workflowId" | "requestedById"
>) => {
  while (true) {
    const done = await prisma.$transaction(async (tx) => {
      if (!(await lockWorkspace(tx, workspaceId))) return true;
      const request = await tx.pendingWorkspaceCleanup.findUnique({
        where: { workspaceId, workflowId, requestedById },
        select: { requestedById: true },
      });
      if (!request?.requestedById)
        throw new Error("Missing workspace deletion request");
      const workspace = await tx.workspace.findUniqueOrThrow({
        where: { id: workspaceId },
        select: {
          isSuspended: true,
          stripeId: true,
          members: { take: 1, select: { userId: true } },
        },
      });
      if (!workspace.isSuspended)
        throw new Error("Cannot purge an active workspace");
      // A previous Builder may have authorized an invitation before revocation.
      if (workspace.members.length)
        await tx.memberInWorkspace.deleteMany({ where: { workspaceId } });

      const deleted = process.env.DATABASE_URL?.startsWith("mysql://")
        ? await deleteMysqlResultBatch(tx, workspaceId)
        : await deletePostgresResultBatch(tx, workspaceId);
      if (deleted > 0) return false;

      // An older builder instance may still have attached a new customer.
      if (workspace.stripeId)
        await queueSubscriptionCancellation(
          tx,
          workspaceId,
          workspace.stripeId,
          { workspaceDeleted: false },
        );
      await tx.workspace.delete({ where: { id: workspaceId } });
      return true;
    });
    if (done) return;
  }
};

const deletePostgresResultBatch = async (
  tx: Prisma.TransactionClient,
  workspaceId: string,
) => {
  const typebot = { workspaceId };
  const results = await tx.result.findMany({
    where: { typebot },
    select: { id: true },
    take: RESULT_BATCH_SIZE,
  });
  if (!results.length) return 0;
  const { count } = await tx.result.deleteMany({
    where: { typebot, id: { in: results.map(({ id }) => id) } },
  });
  return count;
};

// In MySQL's relationMode = "prisma", even deleteMany({ limit }) first
// selects every matching key. Lock bots and results throughout each batch.
const deleteMysqlResultBatch = async (
  tx: Prisma.TransactionClient,
  workspaceId: string,
) => {
  const results = await tx.$queryRaw<{ id: string }[]>`
    SELECT r.id FROM Typebot t JOIN Result r ON r.typebotId = t.id
    WHERE t.workspaceId = ${workspaceId}
    LIMIT ${RESULT_BATCH_SIZE} FOR UPDATE
  `;
  if (results.length === 0)
    return tx.$executeRaw`
      DELETE FROM RuntimeMediaIdCache WHERE publicTypebotId IN (
        SELECT p.id FROM PublicTypebot p JOIN Typebot t ON t.id = p.typebotId
        WHERE t.workspaceId = ${workspaceId}
      ) LIMIT ${CHILD_BATCH_SIZE}
    `;

  const ids = Prisma.join(results.map(({ id }) => id));
  // One result alone can exceed the row limit. Commit a full child batch
  // before continuing with the same results in the next transaction.
  for (const table of [
    Prisma.sql`Answer`,
    Prisma.sql`AnswerV2`,
    Prisma.sql`Log`,
    Prisma.sql`VisitedEdge`,
    Prisma.sql`SetVariableHistoryItem`,
  ]) {
    const deleted = await tx.$executeRaw`
      DELETE FROM ${table} WHERE resultId IN (${ids}) LIMIT ${CHILD_BATCH_SIZE}
    `;
    if (deleted === CHILD_BATCH_SIZE) return deleted;
  }

  return tx.$executeRaw`DELETE FROM Result WHERE id IN (${ids})`;
};
