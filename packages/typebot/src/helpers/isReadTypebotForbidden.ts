import { env } from "@typebot.io/env";
import { WorkspaceRole } from "@typebot.io/prisma/enum";
import type { Prisma } from "@typebot.io/prisma/types";
import type { Workspace } from "@typebot.io/workspaces/schemas";

export const isReadTypebotForbidden = async (
  typebot: {
    collaborators: Pick<Prisma.CollaboratorsOnTypebots, "userId">[];
  } & {
    workspace: Pick<Workspace, "isSuspended" | "isPastDue"> & {
      members: Pick<Prisma.MemberInWorkspace, "userId" | "role">[];
    };
  },
  user?: Pick<Prisma.User, "email" | "id"> | null,
) => {
  if (!user) return true;
  if (user.email && env.ADMIN_EMAIL?.includes(user.email)) return false;
  if (typebot.workspace.isSuspended || typebot.workspace.isPastDue) return true;
  const member = typebot.workspace.members.find(
    (member) => member.userId === user.id,
  );
  if (!member) return true;
  return (
    member.role === WorkspaceRole.GUEST &&
    !typebot.collaborators.some(
      (collaborator) => collaborator.userId === user.id,
    )
  );
};
