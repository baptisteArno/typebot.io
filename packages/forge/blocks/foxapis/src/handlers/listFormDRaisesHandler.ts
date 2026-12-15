import { createActionHandler } from "@typebot.io/forge";
import { parseUnknownError } from "@typebot.io/lib/parseUnknownError";
import { listFormDRaises } from "../actions/listFormDRaises";
import { callFoxApis } from "../helpers/callFoxApis";
import { mapRecordsToVariables } from "../helpers/mapRecordsToVariables";
import { parseRecords } from "../helpers/parseRecords";

export const listFormDRaisesHandler = createActionHandler(listFormDRaises, {
  server: async ({
    credentials: { apiKey },
    options: {
      state,
      industry,
      minimumAmount,
      filedFrom,
      filedTo,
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
        path: "/v1/raises/form-d/list",
        searchParams: {
          state,
          industry,
          amount_min: minimumAmount,
          date_from: filedFrom,
          date_to: filedTo,
          limit: limit ?? 10,
        },
      });
      const records = parseRecords(answer);
      if (records.length === 0)
        return logs.add({
          status: "info",
          description: "FoxAPIs found no Form D raises for these filters",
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
          context: "While listing Form D raises with FoxAPIs",
        }),
      );
    }
  },
});
