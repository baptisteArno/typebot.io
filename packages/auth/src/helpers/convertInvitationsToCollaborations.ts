import { WorkspaceRole } from "@typebot.io/prisma/enum";
import { lockWorkspace } from "@typebot.io/prisma/lockWorkspace";
import type { Prisma } from "@typebot.io/prisma/types";

export type InvitationWithWorkspaceId = Prisma.Invitation & {
  typebot: {
    workspaceId: string | null;
  };
};

export const convertInvitationsToCollaborations = async (
  p: Prisma.PrismaClient,
  { id, email }: { id: string; email: string },
  invitations: InvitationWithWorkspaceId[],
) => {
  for (const { typebot, typebotId, type } of invitations) {
    const { workspaceId } = typebot;
    if (!workspaceId) continue;
    await p.$transaction(async (tx) => {
      if (!(await lockWorkspace(tx, workspaceId))) return;
      const { count } = await tx.invitation.deleteMany({
        where: { email, typebotId, type, typebot: { workspaceId } },
      });
      if (!count) return;
      await tx.collaboratorsOnTypebots.createMany({
        data: [{ typebotId, type, userId: id }],
        skipDuplicates: true,
      });
      await tx.memberInWorkspace.createMany({
        data: [{ userId: id, workspaceId, role: WorkspaceRole.GUEST }],
        skipDuplicates: true,
      });
    });
  }
};
