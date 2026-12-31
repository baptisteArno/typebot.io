import { env } from "@typebot.io/env";
import { WorkspaceRole } from "@typebot.io/prisma/enum";
import type { Prisma } from "@typebot.io/prisma/types";
import { settingsSchema } from "@typebot.io/settings/schemas";
import type { Workspace } from "@typebot.io/workspaces/schemas";

export const isReadTypebotForbidden = async (
  typebot: {
    settings?: Prisma.Typebot["settings"];
    collaborators: Pick<Prisma.CollaboratorsOnTypebots, "userId">[];
  } & {
    workspace: Pick<Workspace, "isSuspended" | "isPastDue"> & {
      members: Pick<Prisma.MemberInWorkspace, "userId" | "role">[];
    };
  },
  user?: Pick<Prisma.User, "email" | "id">,
) => {
  const settings = typebot.settings
    ? settingsSchema.parse(typebot.settings)
    : undefined;
  const isTypebotPublic = settings?.publicShare?.isEnabled === true;
  if (isTypebotPublic) return false;
  if (!user || typebot.workspace.isSuspended || typebot.workspace.isPastDue)
    return true;
  if (env.ADMIN_EMAIL?.some((email) => email === user.email)) return false;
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
