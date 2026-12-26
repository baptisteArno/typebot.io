import { z } from "@typebot.io/zod";

const startedResultSchema = z.object({ id: z.string(), writeKey: z.string() });

export type StartedResult = z.infer<typeof startedResultSchema>;

const sessionStorageKey = (typebotId: string) => `result:${typebotId}`;

export const getExistingResultFromSession = (typebotId: string) => {
  try {
    return startedResultSchema.parse(
      JSON.parse(sessionStorage.getItem(sessionStorageKey(typebotId)) ?? ""),
    );
  } catch {
    /* empty */
  }
};

export const setResultInSession = (
  typebotId: string,
  { id, writeKey }: StartedResult,
) => {
  try {
    return sessionStorage.setItem(
      sessionStorageKey(typebotId),
      JSON.stringify({ id, writeKey }),
    );
  } catch {
    /* empty */
  }
};
