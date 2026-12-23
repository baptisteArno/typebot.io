import type { TypebotV6 } from "@typebot.io/typebot/schemas/typebot";
import { areTypebotsEqual } from "@/features/publish/helpers/areTypebotsEqual";
import { isOwnTypebotVersion } from "./isOwnTypebotVersion";

export const mergeSavedTypebot = ({
  openTypebot,
  sentTypebot,
  savedTypebot,
  lastSavedAt,
}: {
  openTypebot: TypebotV6;
  sentTypebot: TypebotV6;
  savedTypebot: TypebotV6;
  lastSavedAt: Date | undefined;
}): TypebotV6 => {
  const isAnswerFromOlderSave = openTypebot.updatedAt > savedTypebot.updatedAt;
  if (isAnswerFromOlderSave) return openTypebot;

  const isAlreadyReloadedFromThisSave =
    openTypebot.updatedAt.getTime() === savedTypebot.updatedAt.getTime();
  if (
    !isAlreadyReloadedFromThisSave &&
    !isOwnTypebotVersion({ openTypebot, sentTypebot, lastSavedAt })
  )
    return savedTypebot;

  const openTypebotOnSavedVersion = {
    ...openTypebot,
    updatedAt: savedTypebot.updatedAt,
    folderId: savedTypebot.folderId,
  };
  const hasEditsSinceSending = !areTypebotsEqual(openTypebot, sentTypebot);
  if (
    hasEditsSinceSending ||
    areTypebotsEqual(openTypebotOnSavedVersion, savedTypebot)
  )
    return openTypebotOnSavedVersion;

  // The server cleans some fields. Without its answer, the open typebot never
  // matches the saved one and autosave loops.
  return savedTypebot;
};
