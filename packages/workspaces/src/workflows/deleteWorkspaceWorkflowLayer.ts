import { inspect } from "node:util";
import prisma from "@typebot.io/prisma";
import { reportWorkflowFailureToSentry } from "@typebot.io/telemetry/reportWorkflowFailureToSentry";
import { Clock, Effect, Result, Schema } from "effect";
import { Activity, DurableClock } from "effect/unstable/workflow";
import {
  finishWorkspaceCleanup,
  type WorkspaceCleanupDependencies,
} from "../application/finishWorkspaceCleanup";
import { purgeWorkspace } from "../infrastructure/purgeWorkspace";
import { DeleteWorkspaceWorkflow } from "./deleteWorkspaceWorkflow";

export const deleteWorkspaceWorkflowLayer = (
  dependencies: WorkspaceCleanupDependencies,
) =>
  DeleteWorkspaceWorkflow.toLayer(
    Effect.fnUntraced(function* ({ workspaceId, workflowId }) {
      const where = { workspaceId, workflowId };
      const findRequest = () =>
        prisma.pendingWorkspaceCleanup.findUnique({ where });
      // The authenticated RPC only names a request. The committed row is the
      // authority for deletion, including the canonical id and billing data.
      const accepted = yield* runStep(
        "PurgeWorkspace",
        Schema.Boolean,
        Effect.tryPromise(async () => {
          await prisma.pendingWorkspaceCleanup.updateMany({
            where,
            data: { claimedUntil: null },
          });
          const cleanup = await findRequest();
          if (!cleanup) return false;
          if (cleanup.requestedById !== null) await purgeWorkspace(cleanup);
          return true;
        }),
        workflowId,
      );
      if (!accepted) return;

      const cleanupResources = (name: string) =>
        runStep(
          name,
          Schema.Struct({
            recheckDelay: Schema.Number,
            expiryDelay: Schema.Number,
          }),
          Effect.gen(function* () {
            const cleanup = yield* Effect.tryPromise(findRequest);
            if (!cleanup) return { recheckDelay: 0, expiryDelay: 0 };
            yield* finishWorkspaceCleanup(cleanup, dependencies);
            const now = yield* Clock.currentTimeMillis;
            const current = yield* Effect.tryPromise(findRequest);
            return {
              recheckDelay: current?.stripeRecheckAt
                ? Math.max(1, current.stripeRecheckAt.getTime() - now)
                : 0,
              expiryDelay: current
                ? Math.max(1, current.checkoutExpiresAt.getTime() - now)
                : 0,
            };
          }),
          workflowId,
        );
      let schedule = yield* cleanupResources("CleanupWorkspaceResources");
      for (let attempt = 1; schedule.recheckDelay; attempt++) {
        yield* DurableClock.sleep({
          name: `AwaitInFlightReactivation-${attempt}`,
          duration: schedule.recheckDelay,
          inMemoryThreshold: "0 seconds",
        });
        schedule = yield* cleanupResources(
          `ReconcileWorkspaceSubscriptions-${attempt}`,
        );
      }
      if (!schedule.expiryDelay) return;
      yield* DurableClock.sleep({
        name: "AwaitLateCheckouts",
        duration: schedule.expiryDelay,
        inMemoryThreshold: "0 seconds",
      });
      yield* runStep(
        "ExpireWorkspaceCheckoutReferences",
        Schema.Void,
        Effect.tryPromise(async () => {
          await prisma.pendingWorkspaceCleanup.deleteMany({
            where: {
              ...where,
              requestedById: null,
              hasFilesToDelete: false,
              stripeIdToRecheck: null,
              stripeIds: { equals: [] },
            },
          });
        }),
        workflowId,
      );
    }),
  );

// Failed activities are replayed from the journal. A new attempt needs a
// distinct activity name and a durable timer, including after a worker restart.
const QUICK_RETRIES = 3;
const runStep = Effect.fnUntraced(function* <A>(
  name: string,
  success: Schema.Codec<A>,
  execute: Effect.Effect<A, unknown>,
  workflowId: string,
) {
  for (let attempt = 1; ; attempt++) {
    const result = yield* Activity.make({
      name: `${name}-${attempt}`,
      success,
      error: Schema.String,
      execute: execute.pipe(
        Effect.tapError((error) =>
          Effect.logError(
            "Workspace deletion step failed",
            name,
            attempt,
            // The log exporter drops messages, causes and aggregated errors.
            inspect(error, { depth: 6 }),
          ),
        ),
        // The customer waits for hours from here, so report it, but only once.
        Effect.tapError((error) =>
          attempt === QUICK_RETRIES + 1
            ? reportWorkflowFailureToSentry(error, {
                rpc: "StartDeleteWorkspaceWorkflow",
                workflow: DeleteWorkspaceWorkflow.name,
                workflowId,
              })
            : Effect.void,
        ),
        Effect.mapError(() => name),
      ),
    })
      .asEffect()
      .pipe(Effect.result);
    if (Result.isSuccess(result)) return result.success;
    yield* DurableClock.sleep({
      name: `Retry-${name}-${attempt}`,
      duration: attempt <= QUICK_RETRIES ? "2 minutes" : "1 hour",
    });
  }
});
