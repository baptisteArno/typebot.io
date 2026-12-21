import { lockWorkspace } from "@typebot.io/prisma/lockWorkspace";
import type { Prisma } from "@typebot.io/prisma/types";

export const joinWorkspaces = async (
  p: Prisma.PrismaClient,
  { id, email }: { id: string; email: string },
  invitations: Prisma.WorkspaceInvitation[],
) => {
  for (const invitation of invitations) {
    await p.$transaction(async (tx) => {
      const { workspaceId, type } = invitation;
      if (!(await lockWorkspace(tx, workspaceId))) return;
      const { count } = await tx.workspaceInvitation.deleteMany({
        where: { id: invitation.id, email, workspaceId, type },
      });
      if (!count) return;
      // A typebot invitation may have added this user as a guest earlier in sign-up.
      const promoted = await tx.memberInWorkspace.updateMany({
        where: { userId: id, workspaceId, role: "GUEST" },
        data: { role: type },
      });
      if (promoted.count) return;
      await tx.memberInWorkspace.createMany({
        data: [{ workspaceId, role: type, userId: id }],
        skipDuplicates: true,
      });
    });
  }
};
