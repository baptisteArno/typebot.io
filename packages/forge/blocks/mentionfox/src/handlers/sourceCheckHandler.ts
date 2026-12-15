import { createActionHandler } from "@typebot.io/forge";
import { parseUnknownError } from "@typebot.io/lib/parseUnknownError";
import { sourceCheck } from "../actions/sourceCheck";
import { callMentionFox } from "../helpers/callMentionFox";
import { mapAnswerToVariables } from "../helpers/mapAnswerToVariables";

export const sourceCheckHandler = createActionHandler(sourceCheck, {
  server: async ({
    credentials: { apiKey },
    options: { input, name, title, employer, responseMapping },
    variables,
    logs,
  }) => {
    if (!apiKey) return logs.add("MentionFox API key is required");
    if (!input) return logs.add("Pitch, name or link is required");
    try {
      const answer = await callMentionFox({
        apiKey,
        tool: "source_check",
        args: {
          input: input,
          name: name,
          title: title,
          employer: employer,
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
          context: "While running a Source Check with MentionFox",
        }),
      );
    }
  },
});
