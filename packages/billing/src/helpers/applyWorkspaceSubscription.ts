import { ORPCError } from "@orpc/server";
import { removeWorkspaceObjectsOrThrow } from "@typebot.io/lib/s3/removeObjectsRecursively";
import prisma from "@typebot.io/prisma";
import { WorkspaceRole } from "@typebot.io/prisma/enum";
import { lockWorkspace } from "@typebot.io/prisma/lockWorkspace";
import type { Prisma } from "@typebot.io/prisma/types";
import { runStandaloneWorkspaceCleanup } from "@typebot.io/workspaces/application/finishWorkspaceCleanup";
import { queueSubscriptionCancellation } from "@typebot.io/workspaces/application/queueSubscriptionCancellation";
import { cancelDeletedWorkspaceSubscriptions } from "./cancelDeletedWorkspaceSubscriptions";

export const applyWorkspaceSubscription = async (
  workspaceId: string,
  stripeId: string,
  getData?: (
    tx: Prisma.Prisma.TransactionClient,
  ) => Promise<Prisma.Prisma.WorkspaceUpdateInput>,
) => {
  const { workspace, cleanup } = await prisma.$transaction(async (tx) => {
    const exists = await lockWorkspace(tx, workspaceId);
    if (
      await queueSubscriptionCancellation(tx, workspaceId, stripeId, {
        workspaceDeleted: !exists,
      })
    )
      return {
        workspace: null,
        cleanup: exists
          ? null
          : await tx.pendingWorkspaceCleanup.findUnique({
              where: { workspaceId, workflowId: null },
            }),
      };
    if (!getData) return { workspace: null, cleanup: null };
    if (!exists)
      throw new ORPCError("NOT_FOUND", {
        message: "Workspace not found for subscription",
      });
    const data = await getData(tx);
    const workspace = await tx.workspace.update({
      where: { id: workspaceId },
      data,
      include: {
        members: {
          select: { userId: true },
          where: { role: WorkspaceRole.ADMIN },
        },
      },
    });
    return { workspace, cleanup: null };
  });

  // Without a worker a checkout can arrive after the last inline call.
  // Leave Stripe a retryable failure if its subscription cannot be canceled.
  if (cleanup) {
    const complete = await runStandaloneWorkspaceCleanup(cleanup, {
      cancelSubscriptions: cancelDeletedWorkspaceSubscriptions,
      removeObjects: removeWorkspaceObjectsOrThrow,
    });
    if (!complete) throw new Error("Checkout cancellation is still pending");
  }
  return workspace;
};
