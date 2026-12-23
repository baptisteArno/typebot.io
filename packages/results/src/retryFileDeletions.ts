import { deleteArchivedFiles } from "@typebot.io/lib/s3/deleteArchivedFiles";
import { fileDeletionStores } from "@typebot.io/lib/s3/fileDeletionStores";
import prisma from "@typebot.io/prisma";
import { hasFileDeletionSchema } from "@typebot.io/prisma/hasFileDeletionSchema";
import { z } from "zod";
import { checkFileDeletionHold } from "./checkFileDeletionHold";
import { recordFileDeletionAttempt } from "./recordFileDeletionAttempt";

export const retryFileDeletions = async (target?: {
  typebotId: string;
  workspaceId: string;
}) => {
  if (!(await hasFileDeletionSchema())) return 0;
  const stores = fileDeletionStores();
  const due = target
    ? { ...target, recheck: false }
    : { nextAttemptAt: { lte: new Date() } };
  const requests = await prisma.pendingFileDeletion.findMany({
    where: due,
    orderBy: { nextAttemptAt: "asc" },
    take: 1000,
  });

  // Group a large result deletion into one listing per bucket. Never expand
  // a committed request to all results, including those created afterwards.
  let failed = false;
  const groups = Map.groupBy(requests, (job) =>
    JSON.stringify([job.workspaceId, job.typebotId, job.stores, job.recheck]),
  );
  for (const jobs of groups.values()) {
    const { workspaceId, typebotId } = jobs[0];
    try {
      checkFileDeletionHold(workspaceId);
      const expectedStores = z
        .array(z.string())
        .nonempty()
        .parse(jobs[0].stores);
      const scope = {
        workspaceId,
        typebotId,
        resultIds: new Set(
          jobs.flatMap((job) => z.array(z.string()).parse(job.resultIds)),
        ),
        deleteBot: jobs.some((job) => job.deleteBot),
        exportVersions: new Set(jobs.map((job) => job.exportVersion)),
      };
      const outcomes = await Promise.allSettled(
        expectedStores.map(async (id) => {
          const store = stores.find((s) => s.id === id);
          if (!store) throw new Error("Missing file deletion store");
          await deleteArchivedFiles(store, scope);
        }),
      );
      if (outcomes.some((outcome) => outcome.status === "rejected"))
        throw new Error("Storage cleanup failed");
      await recordFileDeletionAttempt(jobs, "success");
    } catch {
      failed = true;
      await recordFileDeletionAttempt(jobs, "failure");
    }
  }
  if (failed) throw new Error("File deletion pending. Retry cleanup.");
  return requests.length;
};
