import type { LogInSession } from "@typebot.io/logs/schemas";
import { withResultWrite } from "./withResultWrite";

export const saveLogs = (logs: (LogInSession & { resultId: string })[]) => {
  const resultId = logs[0]?.resultId;
  if (!resultId) return;
  if (logs.some((item) => item.resultId !== resultId))
    throw new Error("Cannot mix chat results");
  return withResultWrite({ resultId }, (tx) =>
    tx.log.createMany({
      data: logs.map((l) => ({
        ...l,
        status: l.status ?? "error",
      })),
    }),
  );
};
