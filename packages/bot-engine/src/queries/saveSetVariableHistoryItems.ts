import { JsonNull } from "@typebot.io/prisma/enum";
import type { SetVariableHistoryItem } from "@typebot.io/variables/schemas";
import { withResultWrite } from "./withResultWrite";

export const saveSetVariableHistoryItems = (
  setVariableHistory: SetVariableHistoryItem[],
) => {
  const resultId = setVariableHistory[0]?.resultId;
  if (!resultId) return;
  if (setVariableHistory.some((item) => item.resultId !== resultId))
    throw new Error("Cannot mix chat results");
  return withResultWrite({ resultId }, (tx) =>
    tx.setVariableHistoryItem.createMany({
      data: setVariableHistory.map((item) => ({
        ...item,
        value: item.value === null ? JsonNull : item.value,
      })),
      skipDuplicates: true,
    }),
  );
};
