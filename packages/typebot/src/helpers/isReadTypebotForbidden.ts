import { env } from "@typebot.io/env";
import { WorkspaceRole } from "@typebot.io/prisma/enum";
import type { Prisma } from "@typebot.io/prisma/types";
import { settingsSchema } from "@typebot.io/settings/schemas";
import type { Workspace } from "@typebot.io/workspaces/schemas";

export const isReadTypebotForbidden = async (
  typebot: {
    workspaceId?: string;
    settings?: Prisma.Typebot["settings"];
    collaborators: Pick<Prisma.CollaboratorsOnTypebots, "userId">[];
  } & {
    workspace: Pick<Workspace, "isSuspended" | "isPastDue"> & {
      members: Pick<Prisma.MemberInWorkspace, "userId" | "role">[];
    };
  },
  user?: Pick<Prisma.User, "email" | "id"> | null,
) => {
  const settings = typebot.settings
    ? settingsSchema.parse(typebot.settings)
    : undefined;
  const isTypebotPublic = settings?.publicShare?.isEnabled === true;
  if (isTypebotPublic) {
    if (!typebot.workspace.isSuspended) return false;
    // An in-flight save can restore publicShare after deletion was accepted.
    if (!typebot.workspaceId) return true;
    const { default: prisma } = await import("@typebot.io/prisma");
    return Boolean(
      await prisma.pendingWorkspaceCleanup.findUnique({
        where: { workspaceId: typebot.workspaceId },
        select: { workspaceId: true },
      }),
    );
  }
  if (!user) return true;
  if (user.email && env.ADMIN_EMAIL?.includes(user.email)) return false;
  return (
    typebot.workspace.isSuspended ||
    typebot.workspace.isPastDue ||
    (!typebot.collaborators.some(
      (collaborator) => collaborator.userId === user.id,
    ) &&
      !typebot.workspace.members.some(
        (member) =>
          member.userId === user.id && member.role !== WorkspaceRole.GUEST,
      ))
  );
};
