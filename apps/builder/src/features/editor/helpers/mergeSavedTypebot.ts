import type { Typebot, TypebotV6 } from "@typebot.io/typebot/schemas/typebot";

// The server ignores a folder that no longer exists. Without its answer, the
// local typebot never matches the saved one and autosave loops.
export const mergeSavedTypebot = (
  localTypebot: TypebotV6,
  savedTypebot: Pick<Typebot, "id" | "updatedAt" | "folderId">,
): TypebotV6 => {
  const hasOpenedAnotherTypebotSinceSaving =
    localTypebot.id !== savedTypebot.id;
  if (hasOpenedAnotherTypebotSinceSaving) return localTypebot;
  return {
    ...localTypebot,
    updatedAt: savedTypebot.updatedAt,
    folderId: savedTypebot.folderId,
  };
};
