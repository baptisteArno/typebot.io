import type { TypebotV6 } from "@typebot.io/typebot/schemas/typebot";

// The editor reloads a bot when someone else saved it. Local edits keep the
// date of the version they started from, so any other date is not ours.
export const isOwnTypebotVersion = ({
  openTypebot,
  sentTypebot,
  lastSavedAt,
}: {
  openTypebot: Pick<TypebotV6, "updatedAt">;
  sentTypebot: Pick<TypebotV6, "updatedAt">;
  lastSavedAt: Date | undefined;
}) =>
  [sentTypebot.updatedAt, lastSavedAt].some(
    (date) => date?.getTime() === openTypebot.updatedAt.getTime(),
  );
