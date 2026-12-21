import type { Prisma } from "@typebot.io/prisma/types";
import { pendingStripeIdsSchema } from "../domain/pendingStripeIdsSchema";

// Until the last batch, the workspace lock serializes checkout and deletion.
// Afterwards compare the claim and customer list to avoid losing a webhook
// that arrives while a worker is acknowledging previous cancellations.
export const queueSubscriptionCancellation = async (
  tx: Prisma.Prisma.TransactionClient,
  workspaceId: string,
  stripeId: string,
  { workspaceDeleted }: { workspaceDeleted: boolean },
) => {
  const cleanup = await tx.pendingWorkspaceCleanup.findUnique({
    where: { workspaceId },
    select: { stripeIds: true, claimedUntil: true, workflowId: true },
  });
  if (!cleanup) return false;
  const ids = pendingStripeIdsSchema.parse(cleanup.stripeIds);
  const knownCustomer = ids.includes(stripeId);
  if (knownCustomer && !workspaceDeleted) return true;

  const { count } = await tx.pendingWorkspaceCleanup.updateMany({
    where: {
      workspaceId,
      claimedUntil: cleanup.claimedUntil,
      workflowId: cleanup.workflowId,
      stripeIds: { equals: ids },
    },
    data: {
      stripeIds: knownCustomer ? ids : [...ids, stripeId],
      // A new subscription for the same customer might be missing from an
      // in-flight Stripe listing. Invalidate its claim before acknowledging.
      claimedUntil: workspaceDeleted ? new Date() : undefined,
      // A completed Effect execution cannot be restarted with the same key.
      workflowId:
        workspaceDeleted && cleanup.workflowId
          ? crypto.randomUUID()
          : undefined,
    },
  });
  if (!count)
    throw new Error(
      "Workspace cleanup changed during checkout. Retry the webhook.",
    );
  return true;
};
