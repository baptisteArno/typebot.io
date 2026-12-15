import { createActionHandler } from "@typebot.io/forge";
import { parseUnknownError } from "@typebot.io/lib/parseUnknownError";
import { listLayoffNotices } from "../actions/listLayoffNotices";
import { callFoxApis } from "../helpers/callFoxApis";
import { mapRecordsToVariables } from "../helpers/mapRecordsToVariables";
import { parseRecords } from "../helpers/parseRecords";

export const listLayoffNoticesHandler = createActionHandler(listLayoffNotices, {
  server: async ({
    credentials: { apiKey },
    options: {
      company,
      state,
      noticesFrom,
      noticesTo,
      minimumEmployees,
      limit,
      responseMapping,
    },
    variables,
    logs,
  }) => {
    if (!apiKey) return logs.add("FoxAPIs API key is required");
    try {
      const answer = await callFoxApis({
        apiKey,
        method: "get",
        path: "/v1/layoffs/list",
        searchParams: {
          company,
          state,
          date_from: noticesFrom,
          date_to: noticesTo,
          min_employees: minimumEmployees,
          limit: limit ?? 10,
        },
      });
      const records = parseRecords(answer);
      if (records.length === 0)
        return logs.add({
          status: "info",
          description: "FoxAPIs found no layoff notices for these filters",
        });
      const { variables: variablesToSet, missingFields } =
        mapRecordsToVariables({ records, responseMapping });
      if (variablesToSet.length > 0) variables.set(variablesToSet);
      for (const fieldName of missingFields)
        logs.add({
          status: "info",
          description: `FoxAPIs records have no field "${fieldName}"`,
        });
    } catch (error) {
      logs.add(
        await parseUnknownError({
          err: error,
          context: "While listing layoff notices with FoxAPIs",
        }),
      );
    }
  },
});
