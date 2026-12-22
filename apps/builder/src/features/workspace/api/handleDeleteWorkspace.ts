import { ORPCError } from "@orpc/server";
import { cancelDeletedWorkspaceSubscriptions } from "@typebot.io/billing/helpers/cancelDeletedWorkspaceSubscriptions";
import { isFileDeletionOnHold } from "@typebot.io/lib/s3/isFileDeletionOnHold";
import { isS3Configured } from "@typebot.io/lib/s3/isS3Configured";
import { removeWorkspaceObjectsOrThrow } from "@typebot.io/lib/s3/removeObjectsRecursively";
import { isNotEmpty } from "@typebot.io/lib/utils";
import prisma from "@typebot.io/prisma";
import { lockWorkspace } from "@typebot.io/prisma/lockWorkspace";
import type { User } from "@typebot.io/user/schemas";
import { runStandaloneWorkspaceCleanup } from "@typebot.io/workspaces/application/finishWorkspaceCleanup";
import { tryStartDeleteWorkspaceWorkflow } from "@typebot.io/workspaces/workflows/rpc";
import { z } from "zod";
import { isAdminWriteWorkspaceForbidden } from "../helpers/isAdminWriteWorkspaceForbidden";

const STRIPE_RECHECK_DELAY_MS = 5 * 60 * 1000;
const CHECKOUT_GRACE_PERIOD_MS = 7 * 24 * 60 * 60 * 1000;

export const deleteWorkspaceInputSchema = z.object({
  workspaceId: z
    .string()
    .describe(
      "[Where to find my workspace ID?](../how-to#how-to-find-my-workspaceid)",
    ),
});

export const handleDeleteWorkspace = async ({
  input: { workspaceId },
  context: { user },
}: {
  input: z.infer<typeof deleteWorkspaceInputSchema>;
  context: { user: Pick<User, "id" | "email"> };
}) => {
  const cleanup = await prisma.$transaction(async (tx) => {
    await lockWorkspace(tx, workspaceId);
    const pending = await tx.pendingWorkspaceCleanup.findUnique({
      where: { workspaceId },
    });
    if (pending) {
      if (pending.requestedById !== user.id) throw workspaceNotFound();
      return pending;
    }

    const workspace = await tx.workspace.findUnique({
      where: { id: workspaceId },
      select: {
        id: true,
        members: {
          where: { userId: user.id },
          select: { userId: true, role: true },
        },
      },
    });
    if (!workspace || isAdminWriteWorkspaceForbidden(workspace, user))
      throw workspaceNotFound();
    if (isFileDeletionOnHold(workspace.id))
      throw new ORPCError("CONFLICT", {
        message: "Workspace deletion is temporarily paused.",
      });

    // Lock the requesting admin's membership before revoking access. The
    // pending cleanup is the only authority to continue after this commit.
    const { count } = await tx.memberInWorkspace.deleteMany({
      where: { workspaceId: workspace.id, userId: user.id, role: "ADMIN" },
    });
    if (!count) throw workspaceNotFound();

    const restriction = await tx.bannedIp.findFirst({
      where: { responsibleTypebot: { workspaceId: workspace.id } },
      select: { id: true },
    });
    if (restriction)
      throw new ORPCError("CONFLICT", {
        message: "Contact support to delete this workspace.",
      });

    const { stripeId, claimableCustomPlan } = await tx.workspace.update({
      where: { id: workspace.id },
      data: {
        isSuspended: true,
        isQuarantined: true,
        members: { deleteMany: {} },
        invitations: { deleteMany: {} },
      },
      select: { stripeId: true, claimableCustomPlan: { select: { id: true } } },
    });
    const where = { typebot: { workspaceId: workspace.id } };
    await tx.collaboratorsOnTypebots.deleteMany({ where });
    await tx.invitation.deleteMany({ where });
    // Disconnect public routes now. Removing publications here would also
    // load the entire WhatsApp media cache via Prisma's MySQL cascade.
    await tx.typebot.updateMany({
      where: { workspaceId: workspace.id },
      data: {
        publicId: null,
        customDomain: null,
        whatsAppCredentialsId: null,
        isClosed: true,
      },
    });

    return tx.pendingWorkspaceCleanup.create({
      data: {
        workspaceId: workspace.id,
        requestedById: user.id,
        stripeIds: isNotEmpty(stripeId) ? [stripeId] : [],
        // A reactivation in flight may reach Stripe after the first listing,
        // even if the Builder dies before receiving the new subscription.
        stripeIdToRecheck: stripeId || null,
        stripeRecheckAt: stripeId
          ? new Date(Date.now() + STRIPE_RECHECK_DELAY_MS)
          : null,
        claimableCustomPlanId: claimableCustomPlan?.id ?? null,
        // The first checkout may still be open even if this process has no Stripe key.
        checkoutExpiresAt: new Date(Date.now() + CHECKOUT_GRACE_PERIOD_MS),
        hasFilesToDelete: isS3Configured(),
        workflowId: process.env.WORKFLOWS_RPC_SECRET
          ? crypto.randomUUID()
          : null,
        claimedUntil: new Date(),
      },
    });
  });

  if (cleanup.workflowId) {
    await tryStartDeleteWorkspaceWorkflow({
      workspaceId: cleanup.workspaceId,
      workflowId: cleanup.workflowId,
    });
    return { message: "Workspace deletion scheduled" };
  }

  const complete = await runStandaloneWorkspaceCleanup(cleanup, {
    cancelSubscriptions: cancelDeletedWorkspaceSubscriptions,
    removeObjects: removeWorkspaceObjectsOrThrow,
  }).catch((cause) => {
    throw new ORPCError("INTERNAL_SERVER_ERROR", {
      message:
        "Workspace deletion is pending. Retry deletion to finish cleanup.",
      cause,
    });
  });
  if (!complete)
    throw new ORPCError("CONFLICT", {
      message: "Workspace deletion is already in progress.",
    });
  return { message: "Workspace deleted" };
};

const workspaceNotFound = () =>
  new ORPCError("NOT_FOUND", { message: "Workspace not found" });
