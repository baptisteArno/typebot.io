import { createActionHandler } from "@typebot.io/forge";
import { parseUnknownError } from "@typebot.io/lib/parseUnknownError";
import { findBuyersNow } from "../actions/findBuyersNow";
import { callMentionFox } from "../helpers/callMentionFox";
import { mapAnswerToVariables } from "../helpers/mapAnswerToVariables";

export const findBuyersNowHandler = createActionHandler(findBuyersNow, {
  server: async ({
    credentials: { apiKey },
    options: { url, days, limit, state, responseMapping },
    variables,
    logs,
  }) => {
    if (!apiKey) return logs.add("MentionFox API key is required");
    if (!url) return logs.add("Your website is required");
    try {
      const answer = await callMentionFox({
        apiKey,
        tool: "find_buyers_now",
        args: {
          url: url,
          days: days,
          limit: limit,
          state: state,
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
          context: "While finding buyers with MentionFox",
        }),
      );
    }
  },
});
