import { ORPCError } from "@orpc/server";
import { Prisma } from "@prisma/client";
import { env } from "@typebot.io/env";
import { deleteArchivedFiles } from "@typebot.io/lib/s3/deleteArchivedFiles";
import { fileDeletionStores } from "@typebot.io/lib/s3/fileDeletionStores";
import { initClient } from "@typebot.io/lib/s3/initClient";
import { isS3Configured } from "@typebot.io/lib/s3/isS3Configured";
import prisma from "@typebot.io/prisma";
import { hasFileDeletionSchema } from "@typebot.io/prisma/hasFileDeletionSchema";
import { postgresTable } from "@typebot.io/prisma/postgresTable";
import { retryTransaction } from "@typebot.io/prisma/retryTransaction";
import {
  archiveResults,
  defaultArchiveBatchLimits,
} from "@typebot.io/results/archiveResults";
import { checkFileDeletionHold } from "@typebot.io/results/checkFileDeletionHold";
import { queueFileDeletion } from "@typebot.io/results/queueFileDeletion";
import { retryFileDeletions } from "@typebot.io/results/retryFileDeletions";
import { isWriteTypebotForbidden } from "@typebot.io/typebot/helpers/isWriteTypebotForbidden";

export const deleteTypebotData = async (
  typebotId: string,
  user: { id: string },
  request:
    | { deleteBot: true }
    | { deleteBot: false; resultIds: string[] | "all" },
) => {
  // A bulk deletion of results must not follow chats arriving between batches.
  const cutoff =
    request.deleteBot || request.resultIds !== "all"
      ? undefined
      : await getDatabaseTime();
  const target = await prisma.typebot.findUnique({
    where: { id: typebotId },
    select: { workspaceId: true, id: true },
  });
  if (!target || target.id !== typebotId) throw notFound();
  const { workspaceId } = target;

  const migrated = await hasFileDeletionSchema();
  const ids = request.deleteBot ? "all" : request.resultIds;
  const deleteBatch = async (
    tx: Prisma.TransactionClient,
    limits: typeof defaultArchiveBatchLimits,
  ) => {
    await lockTypebotForDeletion(tx, workspaceId, typebotId);
    const bot = await tx.typebot.findUnique({
      where: { id: typebotId, workspaceId },
      select: {
        id: true,
        workspaceId: true,
        updatedAt: true,
        isArchived: true,
        resultsExportVersion: migrated,
        workspace: {
          select: {
            isSuspended: true,
            isPastDue: true,
            members: {
              where: { userId: user.id },
              select: { userId: true, role: true },
            },
          },
        },
        collaborators: {
          where: { userId: user.id },
          select: { userId: true, type: true },
        },
      },
    });
    if (!bot || (await isWriteTypebotForbidden(bot, user))) throw notFound();
    if (bot.isArchived) return true;
    checkFileDeletionHold(workspaceId);
    // An invalid storage must fail before archiveResults deletes anything:
    // it can need several transactions before the files are queued.
    if (migrated) fileDeletionStores();
    let remainingRows = limits.maxRelatedRows;
    if (request.deleteBot && process.env.DATABASE_URL?.startsWith("mysql://")) {
      const publication = await tx.publicTypebot.findUnique({
        where: { typebotId: bot.id },
        select: { id: true },
      });
      // A subquery here would make MySQL scan and lock the media of every bot.
      if (publication)
        remainingRows -= await tx.$executeRaw`DELETE FROM RuntimeMediaIdCache
          WHERE publicTypebotId = ${publication.id} LIMIT ${remainingRows}`;
      if (remainingRows === 0) return false;
    }
    const { resultIds, hasMore } = await archiveResults(
      tx,
      bot.id,
      ids,
      cutoff,
      { maxResults: limits.maxResults, maxRelatedRows: remainingRows },
    );
    const deleteBot = request.deleteBot && !hasMore;
    if (migrated && (resultIds.length || deleteBot))
      await queueFileDeletion(tx, bot, resultIds, deleteBot);
    if (deleteBot) {
      await tx.publicTypebot.deleteMany({ where: { typebotId } });
      await tx.typebot.update({
        where: { id: typebotId, workspaceId },
        data: { isArchived: true, publicId: null, customDomain: null },
      });
    }
    return !hasMore;
  };

  const smallerBatches = [
    { maxResults: 5, maxRelatedRows: 1000 },
    { maxResults: 1, maxRelatedRows: 200 },
  ];
  let limits = defaultArchiveBatchLimits;
  while (true) {
    try {
      const done = await retryTransaction(() =>
        prisma.$transaction(
          (tx) => deleteBatch(tx, limits),
          // Cold batches can exceed 5 s. Stay below PlanetScale's 20 s limit
          // and keep the shorter lock for bots that are still taking chats.
          request.deleteBot ? { timeout: 15_000 } : undefined,
        ),
      );
      if (done) break;
    } catch (cause) {
      if (!isExpiredTransaction(cause)) throw cause;
      const smaller = smallerBatches.shift();
      if (smaller) {
        limits = smaller;
        continue;
      }
      throw new ORPCError("INTERNAL_SERVER_ERROR", {
        message: request.deleteBot
          ? "Typebot deletion timed out. Retry deleting this typebot to finish."
          : "Result deletion timed out. Check the remaining results before trying again.",
        cause,
      });
    }
  }
  const scope = { typebotId, workspaceId };
  if (!migrated) {
    if (!isS3Configured()) return;
    checkFileDeletionHold(workspaceId);
    try {
      const resultIds = await getArchivedResultIds(scope, ids, cutoff);
      await deleteArchivedFiles(
        { id: "primary", client: initClient(), bucket: env.S3_BUCKET },
        {
          ...scope,
          deleteBot: request.deleteBot,
          resultIds,
          exportVersions: new Set(),
          publicOnly: true,
        },
      );
    } catch (cause) {
      throw new ORPCError("INTERNAL_SERVER_ERROR", {
        message:
          !request.deleteBot && ids === "all"
            ? "Results archived. Contact support to finish removing public files. Repeating this request would delete new results."
            : "Archived successfully. Retry this request to finish removing public files.",
        cause,
      });
    }
    return;
  }
  try {
    while (await retryFileDeletions(scope)) {}
  } catch {
    throw new ORPCError("INTERNAL_SERVER_ERROR", {
      message:
        "Archived successfully. File cleanup is pending. Do not repeat the deletion.",
    });
  }
};

// Before the file queue migration, the archived rows are the only record
// of ownership after an interrupted request. A linked result can have files
// under this bot's prefix, so never derive the set from the S3 listing.
const getArchivedResultIds = async (
  { typebotId, workspaceId }: { typebotId: string; workspaceId: string },
  ids: string[] | "all",
  cutoff?: Date,
) => {
  const resultIds = new Set<string>();
  const pageSize = 1000;
  let after: string | undefined;
  while (true) {
    const page = await prisma.result.findMany({
      where: {
        typebotId,
        typebot: { workspaceId },
        isArchived: true,
        id: { in: ids === "all" ? undefined : ids, gt: after },
        createdAt: cutoff && { lt: cutoff },
      },
      select: { id: true },
      orderBy: { id: "asc" },
      take: pageSize,
    });
    for (const { id } of page) resultIds.add(id);
    if (page.length < pageSize) return resultIds;
    after = page[page.length - 1].id;
  }
};

// Only Prisma's local expiry includes these timings and guarantees rollback.
// Other P2028 errors can leave the outcome of the commit unknown.
const isExpiredTransaction = (error: unknown) =>
  error instanceof Prisma.PrismaClientKnownRequestError &&
  error.code === "P2028" &&
  typeof error.meta?.timeout === "number" &&
  typeof error.meta.timeTaken === "number";

// Keep workspace changes out until the permission check and deletion commit.
// Chat writers share both locks, so only chats on this bot have to wait.
// Take both locks before the first MySQL repeatable-read snapshot.
const lockTypebotForDeletion = async (
  tx: Prisma.TransactionClient,
  workspaceId: string,
  typebotId: string,
) => {
  const mysql = process.env.DATABASE_URL?.startsWith("mysql://");
  const workspace = mysql ? Prisma.sql`Workspace` : postgresTable("Workspace");
  const typebot = mysql ? Prisma.sql`Typebot` : postgresTable("Typebot");
  const workspaces = await tx.$queryRaw<{ id: string }[]>`
    SELECT id FROM ${workspace} WHERE id = ${workspaceId} FOR SHARE`;
  if (!workspaces.length) throw notFound();
  const bots = await tx.$queryRaw<{ id: string }[]>`
    SELECT id FROM ${typebot} WHERE id = ${typebotId} FOR UPDATE`;
  if (!bots.length) throw notFound();
};

const notFound = () =>
  new ORPCError("NOT_FOUND", { message: "Typebot not found" });

// Prisma supplies createdAt in UTC even for naive SQL timestamps. Use the
// database epoch to avoid parsing a timestamp in the application time zone.
const getDatabaseTime = async () => {
  const [row] = process.env.DATABASE_URL?.startsWith("mysql://")
    ? await prisma.$queryRaw<
        { ms: bigint }[]
      >`SELECT CAST(UNIX_TIMESTAMP(CURRENT_TIMESTAMP(3)) * 1000 AS UNSIGNED) AS ms`
    : await prisma.$queryRaw<
        { ms: bigint }[]
      >`SELECT FLOOR(EXTRACT(EPOCH FROM CURRENT_TIMESTAMP) * 1000)::bigint AS ms`;
  return new Date(Number(row.ms));
};
