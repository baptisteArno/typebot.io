import { randomUUID } from "node:crypto";
import { fileDeletionStores } from "@typebot.io/lib/s3/fileDeletionStores";
import type { Prisma } from "@typebot.io/prisma/types";

export const queueFileDeletion = async (
  tx: Prisma.Prisma.TransactionClient,
  bot: Pick<
    Prisma.Typebot,
    "id" | "workspaceId" | "resultsExportVersion" | "updatedAt"
  >,
  resultIds: string[],
  deleteBot: boolean,
) => {
  const stores = fileDeletionStores().map(({ id }) => id);

  // A new export must not reuse an old export's key while cleanup is pending.
  await tx.typebot.update({
    where: {
      id: bot.id,
      workspaceId: bot.workspaceId,
      resultsExportVersion: bot.resultsExportVersion,
      updatedAt: bot.updatedAt,
    },
    data: { resultsExportVersion: randomUUID(), updatedAt: bot.updatedAt },
  });
  if (!stores.length) return;
  await tx.pendingFileDeletion.create({
    data: {
      typebotId: bot.id,
      workspaceId: bot.workspaceId,
      exportVersion: bot.resultsExportVersion,
      deleteBot,
      resultIds,
      stores,
    },
  });
};
