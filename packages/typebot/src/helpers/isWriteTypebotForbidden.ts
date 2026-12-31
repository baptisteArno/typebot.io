import { CollaborationType, WorkspaceRole } from "@typebot.io/prisma/enum";
import type { Prisma } from "@typebot.io/prisma/types";

export const isWriteTypebotForbidden = async (
  typebot: {
    collaborators: Pick<Prisma.CollaboratorsOnTypebots, "userId" | "type">[];
  } & {
    workspace: Pick<Prisma.Workspace, "isSuspended" | "isPastDue"> & {
      members: Pick<Prisma.MemberInWorkspace, "userId" | "role">[];
    };
  },
  user: Pick<Prisma.User, "id">,
) => {
  if (typebot.workspace.isSuspended || typebot.workspace.isPastDue) return true;
  const member = typebot.workspace.members.find(
    (member) => member.userId === user.id,
  );
  if (!member) return true;
  return (
    member.role === WorkspaceRole.GUEST &&
    !typebot.collaborators.some(
      (collaborator) =>
        collaborator.userId === user.id &&
        (collaborator.type === CollaborationType.WRITE ||
          collaborator.type === CollaborationType.FULL_ACCESS),
    )
  );
};
