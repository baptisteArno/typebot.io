import { PrismaService } from "@typebot.io/prisma/effect";
import { PrismaLayer } from "@typebot.io/prisma/layer";
import { Effect } from "effect";
import {
  finishWorkspaceCleanup,
  type WorkspaceCleanupDependencies,
} from "./finishWorkspaceCleanup";

export const retryWorkspaceCleanups = Effect.fn("retryWorkspaceCleanups")(
  function* (dependencies: WorkspaceCleanupDependencies) {
    const { pendingWorkspaceCleanup } = yield* PrismaService;
    const pending = yield* pendingWorkspaceCleanup.findMany({
      where: { workflowId: null, claimedUntil: { lte: new Date() } },
      orderBy: { claimedUntil: "asc" },
      take: 100,
    });

    let failures = 0;
    for (const cleanup of pending)
      yield* finishWorkspaceCleanup(cleanup, dependencies).pipe(
        Effect.catch((error) => {
          failures++;
          return Effect.logError(
            "Failed to clean up deleted workspace",
            cleanup.workspaceId,
            error,
          );
        }),
      );
    if (failures)
      return yield* Effect.fail(
        new Error(`Workspace cleanup failed for ${failures} workspace(s)`),
      );
  },
  Effect.provide(PrismaLayer),
  (effect) => Effect.runPromise(effect),
);
