import { ORPCError } from "@orpc/server";
import { getSeatsLimit } from "@typebot.io/billing/helpers/getSeatsLimit";
import { WorkspaceRole } from "@typebot.io/prisma/enum";
import type { Prisma } from "@typebot.io/prisma/types";

// Only holds under concurrent requests when the transaction took `lockWorkspace` first.
export const assertSeatAvailable = async (
  transaction: Prisma.Prisma.TransactionClient,
  workspace: Pick<Prisma.Workspace, "id" | "plan" | "customSeatsLimit">,
) => {
  const seatsLimit = getSeatsLimit(workspace);
  if (seatsLimit === "inf") return;

  const [membersCount, invitationsCount] = await Promise.all([
    transaction.memberInWorkspace.count({
      where: {
        workspaceId: workspace.id,
        role: { not: WorkspaceRole.GUEST },
      },
    }),
    transaction.workspaceInvitation.count({
      where: { workspaceId: workspace.id },
    }),
  ]);

  if (seatsLimit <= membersCount + invitationsCount)
    throw new ORPCError("BAD_REQUEST", {
      message:
        "Seats limit reached. Upgrade your plan or free up a seat by removing a member or a pending invitation.",
    });
};
