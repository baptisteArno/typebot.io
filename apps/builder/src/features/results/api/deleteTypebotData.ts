import { ORPCError } from "@orpc/server";
import { env } from "@typebot.io/env";
import { deleteArchivedFiles } from "@typebot.io/lib/s3/deleteArchivedFiles";
import { fileDeletionStores } from "@typebot.io/lib/s3/fileDeletionStores";
import { initClient } from "@typebot.io/lib/s3/initClient";
import { isS3Configured } from "@typebot.io/lib/s3/isS3Configured";
import prisma from "@typebot.io/prisma";
import { hasFileDeletionSchema } from "@typebot.io/prisma/hasFileDeletionSchema";
import { lockWorkspace } from "@typebot.io/prisma/lockWorkspace";
import { retryTransaction } from "@typebot.io/prisma/retryTransaction";
import { archiveResults } from "@typebot.io/results/archiveResults";
import { checkFileDeletionHold } from "@typebot.io/results/checkFileDeletionHold";
import { queueFileDeletion } from "@typebot.io/results/queueFileDeletion";
import { retryFileDeletions } from "@typebot.io/results/retryFileDeletions";
import { isWriteTypebotForbidden } from "@/features/typebot/helpers/isWriteTypebotForbidden";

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
  const publicResultIds = new Set<string>();
  while (true) {
    const batch = await retryTransaction(() =>
      prisma.$transaction(async (tx) => {
        if (!(await lockWorkspace(tx, workspaceId))) throw notFound();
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
        if (!bot || (await isWriteTypebotForbidden(bot, user)))
          throw notFound();
        if (bot.isArchived)
          return { done: true, deleteBot: false, resultIds: [] };
        checkFileDeletionHold(workspaceId);
        // An invalid storage must fail before archiveResults deletes anything:
        // it can need several transactions before the files are queued.
        if (migrated) fileDeletionStores();
        if (
          request.deleteBot &&
          process.env.DATABASE_URL?.startsWith("mysql://")
        ) {
          const publication = await tx.publicTypebot.findUnique({
            where: { typebotId: bot.id },
            select: { id: true },
          });
          // A subquery here would make MySQL scan and lock the media of every bot.
          const deleted = publication
            ? await tx.$executeRaw`DELETE FROM RuntimeMediaIdCache
          WHERE publicTypebotId = ${publication.id} LIMIT 5000`
            : 0;
          if (deleted === 5000)
            return { done: false, deleteBot: false, resultIds: [] };
        }
        const { resultIds, hasMore } = await archiveResults(
          tx,
          bot.id,
          request.deleteBot ? "all" : request.resultIds,
          cutoff,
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
        return { done: !hasMore, deleteBot, resultIds };
      }),
    );
    // Until the cloud migration, preserve the existing public-only scope.
    // Even in this phase, never delete an unverified linked result.
    if (!migrated) {
      for (const id of batch.resultIds) publicResultIds.add(id);
      if (batch.done) {
        if (isS3Configured() && (batch.deleteBot || publicResultIds.size))
          await deleteArchivedFiles(
            { id: "primary", client: initClient(), bucket: env.S3_BUCKET },
            {
              workspaceId,
              typebotId,
              deleteBot: batch.deleteBot,
              resultIds: publicResultIds,
              exportVersions: new Set(),
              publicOnly: true,
            },
          );
        return;
      }
    }
    if (batch.done) break;
  }
  const scope = { typebotId, workspaceId };
  try {
    while (await retryFileDeletions(scope)) {}
  } catch {
    throw new ORPCError("INTERNAL_SERVER_ERROR", {
      message:
        "Archived successfully. File cleanup is pending. Do not repeat the deletion.",
    });
  }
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
