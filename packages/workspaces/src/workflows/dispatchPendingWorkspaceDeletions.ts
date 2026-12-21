import prisma from "@typebot.io/prisma";
import { Effect, Schedule } from "effect";
import { Singleton } from "effect/unstable/cluster";
import { DeleteWorkspaceWorkflow } from "./deleteWorkspaceWorkflow";

// The builder and the workflow journal use different databases. Dispatch
// only requests that haven't reached their first durable activity.
export const dispatchPendingWorkspaceDeletions = Effect.gen(function* () {
  const requests = yield* Effect.tryPromise(() =>
    prisma.pendingWorkspaceCleanup.findMany({
      where: { workflowId: { not: null }, claimedUntil: { lte: new Date() } },
      orderBy: { claimedUntil: "asc" },
      select: { workspaceId: true, workflowId: true },
      take: 100,
    }),
  );
  for (const { workspaceId, workflowId } of requests) {
    if (!workflowId) continue;
    yield* DeleteWorkspaceWorkflow.execute(
      { workspaceId, workflowId },
      { discard: true },
    );
  }
});

export const WorkspaceDeletionDispatcher = Singleton.make(
  "DispatchPendingWorkspaceDeletions",
  dispatchPendingWorkspaceDeletions.pipe(
    Effect.catchCause((cause) =>
      Effect.logError("Workspace deletion dispatch failed", cause),
    ),
    Effect.repeat(Schedule.spaced("1 minute")),
    Effect.asVoid,
  ),
);
