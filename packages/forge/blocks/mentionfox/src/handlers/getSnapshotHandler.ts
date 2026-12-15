import { createActionHandler } from "@typebot.io/forge";
import { parseUnknownError } from "@typebot.io/lib/parseUnknownError";
import { getSnapshot } from "../actions/getSnapshot";
import { callMentionFox } from "../helpers/callMentionFox";
import { mapAnswerToVariables } from "../helpers/mapAnswerToVariables";

export const getSnapshotHandler = createActionHandler(getSnapshot, {
  server: async ({
    credentials: { apiKey },
    options: { subject, subjectType, company, responseMapping },
    variables,
    logs,
  }) => {
    if (!apiKey) return logs.add("MentionFox API key is required");
    if (!subject) return logs.add("Subject is required");
    if (!subjectType) return logs.add("Subject type is required");
    try {
      const answer = await callMentionFox({
        apiKey,
        tool: "get_snapshot",
        args: {
          subject: subject,
          subject_type: subjectType,
          company: company,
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
          context: "While getting a Snapshot with MentionFox",
        }),
      );
    }
  },
});
