import type { TypebotV6 } from "@typebot.io/typebot/schemas/typebot";
import { isOwnTypebotVersion } from "./isOwnTypebotVersion";

export const pickTypebotToOverwriteWith = ({
  openTypebot,
  conflictingTypebot,
  lastSavedAt,
}: {
  openTypebot: TypebotV6 | undefined;
  conflictingTypebot: TypebotV6;
  lastSavedAt: Date | undefined;
}): TypebotV6 =>
  openTypebot?.id === conflictingTypebot.id &&
  isOwnTypebotVersion({
    openTypebot,
    sentTypebot: conflictingTypebot,
    lastSavedAt,
  })
    ? openTypebot
    : conflictingTypebot;
