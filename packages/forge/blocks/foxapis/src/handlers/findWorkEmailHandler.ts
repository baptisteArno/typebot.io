import { createActionHandler } from "@typebot.io/forge";
import { parseUnknownError } from "@typebot.io/lib/parseUnknownError";
import { findWorkEmail } from "../actions/findWorkEmail";
import { callFoxApis } from "../helpers/callFoxApis";
import { mapRecordsToVariables } from "../helpers/mapRecordsToVariables";
import { parseRecords } from "../helpers/parseRecords";

export const findWorkEmailHandler = createActionHandler(findWorkEmail, {
  server: async ({
    credentials: { apiKey },
    options: { website, personName, responseMapping },
    variables,
    logs,
  }) => {
    if (!apiKey) return logs.add("FoxAPIs API key is required");
    if (!website) return logs.add("Company website is required");
    try {
      const answer = await callFoxApis({
        apiKey,
        method: "post",
        path: "/v1/find_email",
        json: { website, name: personName || undefined },
      });
      const { variables: variablesToSet, missingFields } =
        mapRecordsToVariables({
          records: parseRecords(answer),
          responseMapping,
        });
      if (variablesToSet.length > 0) variables.set(variablesToSet);
      for (const fieldName of missingFields)
        logs.add({
          status: "info",
          description: `FoxAPIs answer has no field "${fieldName}"`,
        });
    } catch (error) {
      logs.add(
        await parseUnknownError({
          err: error,
          context: "While finding a work email with FoxAPIs",
        }),
      );
    }
  },
});
