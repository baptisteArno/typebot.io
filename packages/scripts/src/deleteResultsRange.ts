import { fileDeletionStores } from "@typebot.io/lib/s3/fileDeletionStores";
import prisma from "@typebot.io/prisma";
import { hasFileDeletionSchema } from "@typebot.io/prisma/hasFileDeletionSchema";
import { lockWorkspace } from "@typebot.io/prisma/lockWorkspace";
import { retryTransaction } from "@typebot.io/prisma/retryTransaction";
import { archiveResults } from "@typebot.io/results/archiveResults";
import { checkFileDeletionHold } from "@typebot.io/results/checkFileDeletionHold";
import { queueFileDeletion } from "@typebot.io/results/queueFileDeletion";
import { retryFileDeletions } from "@typebot.io/results/retryFileDeletions";
import {
  assertProductionEnvironment,
  confirmAction,
  getRequiredInput,
  runScript,
} from "./cli";

const deleteResultsRange = async () => {
  assertProductionEnvironment();
  if (!(await hasFileDeletionSchema()))
    throw new Error("File deletion migration required");
  fileDeletionStores({ requireBoth: true });
  const typebotId = await getRequiredInput({
    message: "Typebot ID?",
    name: "typebot-id",
  });
  const from = await getRequiredInput({
    message: "Start date (ISO 8601, exclusive)?",
    name: "from",
    validate: validateDate,
  });
  const to = await getRequiredInput({
    message: "End date (ISO 8601, exclusive)?",
    name: "to",
    validate: validateDate,
  });
  if (Date.parse(from) >= Date.parse(to))
    throw new Error("--from must be earlier than --to");

  const whereClause = {
    typebotId,
    hasStarted: true,
    isArchived: false,
    createdAt: {
      lt: to,
      gt: from,
    },
  };

  const totalResultsToDelete = await prisma.result.count({
    where: whereClause,
  });

  console.log(`Total results to delete: ${totalResultsToDelete}`);

  if (
    !(await confirmAction({
      message: `Archive these ${totalResultsToDelete} production results and delete their files?`,
    }))
  )
    return;

  const target = await prisma.typebot.findUniqueOrThrow({
    where: { id: typebotId, isArchived: false },
    select: { id: true, workspaceId: true },
  });
  const { workspaceId } = target;
  checkFileDeletionHold(workspaceId);
  if (target.id !== typebotId) throw new Error("Non-canonical typebot ID");
  let deletedCount = 0;
  while (deletedCount < totalResultsToDelete) {
    const deleted = await retryTransaction(() =>
      prisma.$transaction(async (tx) => {
        if (!(await lockWorkspace(tx, workspaceId)))
          throw new Error("Workspace not found");
        const bot = await tx.typebot.findUniqueOrThrow({
          where: { id: typebotId, workspaceId, isArchived: false },
          select: {
            id: true,
            workspaceId: true,
            updatedAt: true,
            resultsExportVersion: true,
          },
        });
        const results = await tx.result.findMany({
          where: whereClause,
          select: { id: true },
          take: Math.min(100, totalResultsToDelete - deletedCount),
          orderBy: { createdAt: "desc" },
        });
        if (!results.length) return 0;
        const ids = results.map((r) => r.id);
        const archivedIds = await archiveResults(tx, bot.id, ids);
        if (archivedIds.length !== ids.length)
          throw new Error("Result set changed");
        await queueFileDeletion(tx, bot, archivedIds, false);
        return archivedIds.length;
      }),
    );
    if (!deleted) break;
    deletedCount += deleted;
    console.log(
      `Archived ${deletedCount} / ${totalResultsToDelete} results...`,
    );
  }
  while (await retryFileDeletions({ workspaceId, typebotId })) {}
};

const validateDate = (value: string) =>
  Number.isNaN(Date.parse(value)) ? "Expected an ISO 8601 date" : undefined;

runScript(deleteResultsRange);
