import { cancelDeletedWorkspaceSubscriptions } from "@typebot.io/billing/helpers/cancelDeletedWorkspaceSubscriptions";
import prisma from "@typebot.io/prisma";
import { pendingStripeIdsSchema } from "@typebot.io/workspaces/domain/pendingStripeIdsSchema";
import { readSignedCancellationRequest } from "@typebot.io/workspaces/workflows/requestSubscriptionCancellation";

export const POST = async (request: Request) => {
  const input = await readSignedCancellationRequest(request);
  if (!input) return new Response(null, { status: 401 });

  // The signature authenticates the worker. Only the current deletion request
  // can authorize a customer, and only after the workspace purge committed.
  const { workspaceId, workflowId, stripeId } = input;
  const cleanup = await prisma.pendingWorkspaceCleanup.findUnique({
    where: { workspaceId, workflowId },
    select: { stripeIds: true, stripeIdToRecheck: true, stripeRecheckAt: true },
  });
  if (!cleanup) return new Response(null, { status: 409 });
  const recheckDue =
    cleanup.stripeIdToRecheck === stripeId &&
    cleanup.stripeRecheckAt &&
    cleanup.stripeRecheckAt.getTime() <= Date.now();
  if (
    !recheckDue &&
    !pendingStripeIdsSchema.parse(cleanup.stripeIds).includes(stripeId)
  )
    return new Response(null, { status: 409 });
  const workspace = await prisma.workspace.findUnique({
    where: { id: workspaceId },
    select: { id: true },
  });
  if (workspace) return new Response(null, { status: 409 });

  await cancelDeletedWorkspaceSubscriptions(stripeId);
  return new Response(null, { status: 204 });
};
