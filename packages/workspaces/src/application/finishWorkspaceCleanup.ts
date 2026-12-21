import { PrismaService } from "@typebot.io/prisma/effect";
import { PrismaLayer } from "@typebot.io/prisma/layer";
import type { Prisma } from "@typebot.io/prisma/types";
import { Cause, Clock, Effect, Exit } from "effect";
import { pendingStripeIdsSchema } from "../domain/pendingStripeIdsSchema";
import { purgeWorkspace } from "../infrastructure/purgeWorkspace";

export type WorkspaceCleanupDependencies = {
  cancelSubscriptions: (
    stripeId: string,
    request: Pick<Prisma.PendingWorkspaceCleanup, "workspaceId" | "workflowId">,
  ) => Promise<void>;
  removeObjects: (workspaceId: string) => Promise<void>;
};

const RETRY_AFTER_INTERRUPTION_MS = 10 * 60 * 1000;

export const finishWorkspaceCleanup = Effect.fn("finishWorkspaceCleanup")(
  function* (
    cleanup: Prisma.PendingWorkspaceCleanup,
    { cancelSubscriptions, removeObjects }: WorkspaceCleanupDependencies,
  ) {
    const { workspaceId, workflowId, hasFilesToDelete } = cleanup;
    const { pendingWorkspaceCleanup } = yield* PrismaService;
    // Standalone installations run inline. Only this path needs a lease.
    const claimedUntil = workflowId
      ? null
      : new Date(Date.now() + RETRY_AFTER_INTERRUPTION_MS);
    const where = { workspaceId, workflowId, claimedUntil };
    if (!workflowId) {
      const claimed = yield* pendingWorkspaceCleanup.updateMany({
        where: {
          workspaceId,
          workflowId: null,
          claimedUntil: { equals: cleanup.claimedUntil, lte: new Date() },
        },
        data: { claimedUntil },
      });
      if (!claimed.count) return false;
    }

    const run = Effect.gen(function* () {
      if (!workflowId && cleanup.requestedById !== null)
        yield* Effect.tryPromise(() => purgeWorkspace(cleanup));

      const { stripeIds } = yield* pendingWorkspaceCleanup.findUniqueOrThrow({
        where,
        select: { stripeIds: true },
      });
      const queued = pendingStripeIdsSchema.parse(stripeIds);
      const now = yield* Clock.currentTimeMillis;
      const recheckDue =
        cleanup.stripeRecheckAt && cleanup.stripeRecheckAt.getTime() <= now;
      const customers =
        recheckDue &&
        cleanup.stripeIdToRecheck &&
        !queued.includes(cleanup.stripeIdToRecheck)
          ? [...queued, cleanup.stripeIdToRecheck]
          : queued;
      const steps: Effect.Effect<unknown, unknown>[] = [];
      if (customers.length)
        steps.push(
          Effect.gen(function* () {
            const remaining: string[] = [];
            const errors: unknown[] = [];
            for (const id of customers) {
              const result = yield* Effect.exit(
                Effect.tryPromise(() =>
                  cancelSubscriptions(id, { workspaceId, workflowId }),
                ),
              );
              if (Exit.isFailure(result)) {
                remaining.push(id);
                errors.push(Cause.squash(result.cause));
              }
            }
            const updated = yield* pendingWorkspaceCleanup.updateMany({
              where: { ...where, stripeIds: { equals: queued } },
              data: {
                stripeIds: remaining,
                ...(recheckDue && {
                  stripeIdToRecheck: null,
                  stripeRecheckAt: null,
                }),
              },
            });
            if (!updated.count)
              return yield* Effect.fail(
                new Error("Checkout received during cancellation"),
              );
            if (errors.length)
              return yield* Effect.fail(
                new AggregateError(
                  errors,
                  "Failed to cancel workspace subscriptions",
                ),
              );
          }),
        );
      if (hasFilesToDelete)
        steps.push(
          Effect.tryPromise(() => removeObjects(workspaceId)).pipe(
            Effect.andThen(
              pendingWorkspaceCleanup.updateMany({
                where,
                data: { hasFilesToDelete: false },
              }),
            ),
          ),
        );

      const results = yield* Effect.forEach(steps, Effect.exit, {
        concurrency: 2,
      });
      const errors = results.filter(Exit.isFailure);
      if (errors.length)
        return yield* Effect.fail(
          new AggregateError(
            errors.map(({ cause }) => Cause.squash(cause)),
            "Workspace cleanup failed",
          ),
        );

      // Keep the references for late checkouts, without retaining the requesting user.
      const finished = {
        ...where,
        stripeIds: { equals: [] },
        hasFilesToDelete: false,
      };
      const { checkoutExpiresAt } = cleanup;
      const nextAttempt =
        !recheckDue && cleanup.stripeRecheckAt
          ? cleanup.stripeRecheckAt
          : checkoutExpiresAt;
      const result =
        checkoutExpiresAt > new Date()
          ? yield* pendingWorkspaceCleanup.updateMany({
              where: finished,
              data: {
                requestedById: null,
                claimedUntil: workflowId ? null : nextAttempt,
              },
            })
          : yield* pendingWorkspaceCleanup.deleteMany({ where: finished });
      if (!result.count)
        return yield* Effect.fail(
          new Error("Workspace cleanup changed before completion"),
        );
      return true;
    });

    if (workflowId) return yield* run;
    return yield* run.pipe(
      Effect.onError(() =>
        pendingWorkspaceCleanup
          .updateMany({ where, data: { claimedUntil: new Date() } })
          .pipe(Effect.orDie),
      ),
    );
  },
  Effect.provide(PrismaLayer),
);

export const runStandaloneWorkspaceCleanup = (
  cleanup: Prisma.PendingWorkspaceCleanup,
  dependencies: WorkspaceCleanupDependencies,
) => Effect.runPromise(finishWorkspaceCleanup(cleanup, dependencies));
