import { createActionHandler } from "@typebot.io/forge";
import { parseUnknownError } from "@typebot.io/lib/parseUnknownError";
import { findContactDetails } from "../actions/findContactDetails";
import { callMentionFox } from "../helpers/callMentionFox";
import { mapAnswerToVariables } from "../helpers/mapAnswerToVariables";

export const findContactDetailsHandler = createActionHandler(
  findContactDetails,
  {
    server: async ({
      credentials: { apiKey },
      options: { name, company, responseMapping },
      variables,
      logs,
    }) => {
      if (!apiKey) return logs.add("MentionFox API key is required");
      try {
        const answer = await callMentionFox({
          apiKey,
          tool: "enrich_person",
          args: {
            name: name,
            company: company,
          },
        });
        const { variables: variablesToSet, missingFields } =
          mapAnswerToVariables({ answer, responseMapping });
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
            context: "While finding contact details with MentionFox",
          }),
        );
      }
    },
  },
);
