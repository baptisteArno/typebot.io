import type { SessionState } from "@typebot.io/chat-session/schemas";
import prisma from "@typebot.io/prisma";
import { isWriteTypebotForbidden } from "@typebot.io/typebot/helpers/isWriteTypebotForbidden";

export const isPreviewedWithoutEditAccess = async (state: SessionState) => {
  const { resultId, typebot } = state.typebotsQueue[0];
  const isPreview = !resultId;
  if (!isPreview || state.isTemplatePreview) return false;
  if (!state.previewUserId) return true;
  const user = { id: state.previewUserId };
  const typebotAccess = await prisma.typebot.findUnique({
    where: { id: typebot.id },
    select: {
      collaborators: {
        where: { userId: user.id },
        select: { userId: true, type: true },
      },
      workspace: {
        select: {
          isSuspended: true,
          isPastDue: true,
          members: {
            where: { userId: user.id },
            select: { userId: true, role: true },
          },
        },
      },
    },
  });
  return !typebotAccess || isWriteTypebotForbidden(typebotAccess, user);
};
