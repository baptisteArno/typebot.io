import type { SessionState } from "@typebot.io/chat-session/schemas";
import prisma from "@typebot.io/prisma";
import { isWritableBy } from "@typebot.io/typebot/helpers/isWritableBy";

export const isPreviewedWithoutEditAccess = async (state: SessionState) => {
  const { resultId, typebot } = state.typebotsQueue[0];
  const isPreview = !resultId;
  if (!isPreview) return false;
  if (!state.previewUserId) return true;
  const editableTypebot = await prisma.typebot.findUnique({
    where: {
      id: typebot.id,
      workspace: { isSuspended: false, isPastDue: false },
      ...isWritableBy(state.previewUserId),
    },
    select: { id: true },
  });
  return !editableTypebot;
};
