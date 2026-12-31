import { env } from "@typebot.io/env";
import { type CollaborationType, WorkspaceRole } from "@typebot.io/prisma/enum";

export const getTypebotAccessRight = (
  user: { email: string | null; id: string } | undefined | null,
  typebot: { collaborators: { userId: string; type: CollaborationType }[] } & {
    workspace: { members: { userId: string; role: WorkspaceRole }[] };
  },
): "read" | "write" | "guest" => {
  const member = typebot.workspace.members.find((m) => m.userId === user?.id);
  const collaborator =
    member && typebot.collaborators.find((c) => c.userId === user?.id);
  if (
    collaborator?.type === "WRITE" ||
    collaborator?.type === "FULL_ACCESS" ||
    (member && member.role !== WorkspaceRole.GUEST)
  )
    return "write";

  if (collaborator) return "read";
  if (user?.email && env.ADMIN_EMAIL?.includes(user.email)) return "read";
  return "guest";
};
