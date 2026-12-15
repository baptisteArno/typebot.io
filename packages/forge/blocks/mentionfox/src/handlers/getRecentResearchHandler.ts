import { createActionHandler } from "@typebot.io/forge";
import { parseUnknownError } from "@typebot.io/lib/parseUnknownError";
import { getRecentResearch } from "../actions/getRecentResearch";
import { callMentionFox } from "../helpers/callMentionFox";
import { mapAnswerToVariables } from "../helpers/mapAnswerToVariables";

export const getRecentResearchHandler = createActionHandler(getRecentResearch, {
  server: async ({
    credentials: { apiKey },
    options: { limit, responseMapping },
    variables,
    logs,
  }) => {
    if (!apiKey) return logs.add("MentionFox API key is required");
    try {
      const answer = await callMentionFox({
        apiKey,
        tool: "get_my_recent_research",
        args: {
          limit: limit,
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
          context: "While reading recent research with MentionFox",
        }),
      );
    }
  },
});
