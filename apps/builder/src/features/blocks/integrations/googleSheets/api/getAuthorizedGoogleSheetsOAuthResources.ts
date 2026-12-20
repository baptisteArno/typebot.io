import prisma from "@typebot.io/prisma";
import type { User } from "@typebot.io/user/schemas";
import { isWriteTypebotForbidden } from "@/features/typebot/helpers/isWriteTypebotForbidden";
import { isWriteWorkspaceForbidden } from "@/features/workspace/helpers/isWriteWorkspaceForbidden";

export const getAuthorizedGoogleSheetsOAuthResources = async ({
  workspaceId,
  typebotId,
  user,
}: {
  workspaceId: string;
  typebotId?: string;
  user: Pick<User, "id">;
}) => {
  const workspace = await prisma.workspace.findFirst({
    where: {
      id: workspaceId,
    },
    select: {
      id: true,
      members: { select: { userId: true, role: true } },
    },
  });

  if (
    workspace?.id !== workspaceId ||
    isWriteWorkspaceForbidden(workspace, user)
  )
    return;

  if (!typebotId) return { workspace, typebot: null };

  const typebot = await prisma.typebot.findFirst({
    where: {
      id: typebotId,
      workspaceId,
    },
    select: {
      id: true,
      workspaceId: true,
      version: true,
      updatedAt: true,
      groups: true,
      workspace: {
        select: {
          isSuspended: true,
          isPastDue: true,
          members: {
            select: {
              userId: true,
              role: true,
            },
          },
        },
      },
      collaborators: {
        select: {
          userId: true,
          type: true,
        },
      },
    },
  });

  if (
    typebot?.id !== typebotId ||
    typebot.workspaceId !== workspaceId ||
    (await isWriteTypebotForbidden(typebot, user))
  )
    return;

  return { workspace, typebot };
};
