import { createActionHandler } from "@typebot.io/forge";
import { parseUnknownError } from "@typebot.io/lib/parseUnknownError";
import { scanForMentions } from "../actions/scanForMentions";
import { callMentionFox } from "../helpers/callMentionFox";
import { mapAnswerToVariables } from "../helpers/mapAnswerToVariables";

export const scanForMentionsHandler = createActionHandler(scanForMentions, {
  server: async ({
    credentials: { apiKey },
    options: { topic, hoursBack, sources, responseMapping },
    variables,
    logs,
  }) => {
    if (!apiKey) return logs.add("MentionFox API key is required");
    if (!topic) return logs.add("Topic is required");
    try {
      const answer = await callMentionFox({
        apiKey,
        tool: "scan_for_mentions",
        args: {
          topic: topic,
          hours_back: hoursBack,
          sources: parseSources(sources),
        },
      });
      const { variables: variablesToSet, missingFields } = mapAnswerToVariables(
        { answer, responseMapping },
      );
      if (variablesToSet.length > 0) variables.set(variablesToSet);
      for (const fieldName of missingFields)
        logs.add({
          status: "info",
          description: `MentionFox answer has no field "${fieldName}"`,
        });
    } catch (error) {
      logs.add(
        await parseUnknownError({
          err: error,
          context: "While scanning for mentions with MentionFox",
        }),
      );
    }
  },
});

const parseSources = (sources: string | undefined) => {
  const names = sources
    ?.split(",")
    .map((source) => source.trim())
    .filter((source) => source !== "");
  return names && names.length > 0 ? names : undefined;
};
