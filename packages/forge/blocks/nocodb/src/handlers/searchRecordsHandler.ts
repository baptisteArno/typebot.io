import { createActionHandler } from "@typebot.io/forge";
import { safeKy } from "@typebot.io/lib/ky";
import { parseUnknownError } from "@typebot.io/lib/parseUnknownError";
import { isDefined, isNotDefined } from "@typebot.io/lib/utils";
import { searchRecords } from "../actions/searchRecords";
import { defaultBaseUrl, defaultLimitForSearch } from "../constants";
import { convertFilterToWhereClause } from "../helpers/convertFilterToWhereClause";
import { parseSearchParams } from "../helpers/parseSearchParams";
import type { ListTableRecordsResponse } from "../types";

export const searchRecordsHandler = createActionHandler(searchRecords, {
  server: async ({
    credentials: { baseUrl, apiKey },
    options: { tableId, responseMapping, filter, returnType, viewId },
    variables,
    logs,
  }) => {
    // Avoid leaving records from a previous run in the mapped variables
    const clearMappedVariables = () =>
      variables.set(
        (searchRecords.getSetVariableIds?.({ responseMapping }) ?? []).map(
          (id) => ({ id, value: null }),
        ),
      );

    if (!apiKey) {
      clearMappedVariables();
      return logs.add("API key is required");
    }
    const whereClause = convertFilterToWhereClause(filter);
    if (whereClause.status === "refused") {
      clearMappedVariables();
      return logs.add(whereClause.reason);
    }
    try {
      const data = await safeKy
        .get(`${baseUrl ?? defaultBaseUrl}/api/v2/tables/${tableId}/records`, {
          headers: {
            "xc-token": apiKey,
          },
          searchParams: parseSearchParams({
            where: whereClause.where,
            viewId,
            limit: defaultLimitForSearch,
          }),
        })
        .json<ListTableRecordsResponse>();

      let filterIndex: number | undefined;

      if (returnType && returnType !== "All") {
        const total = data.pageInfo.totalRows;
        if (returnType === "First") {
          filterIndex = 0;
        } else if (returnType === "Last") {
          filterIndex = total - 1;
        } else if (returnType === "Random") {
          filterIndex = Math.floor(Math.random() * total);
        }
      }

      const filteredList =
        isDefined(filterIndex) && data.list[filterIndex]
          ? [data.list[filterIndex]]
          : data.list;

      if (filteredList.length === 0) {
        clearMappedVariables();
        return logs.add({
          status: "info",
          description: `Couldn't find any rows matching the filter`,
          details: JSON.stringify(filter, null, 2),
        });
      }

      responseMapping?.forEach((mapping) => {
        if (!mapping.variableId) return;
        if (
          !mapping.fieldName ||
          isNotDefined(filteredList[0]![mapping.fieldName])
        ) {
          variables.set([{ id: mapping.variableId, value: null }]);
          logs.add(
            mapping.fieldName
              ? `Field ${mapping.fieldName} does not exist in the table`
              : "A response mapping is missing its field name",
          );
          return;
        }

        const items = filteredList.map(
          (item) => item![mapping.fieldName as string],
        );

        variables.set([
          {
            id: mapping.variableId,
            value: items.length === 1 ? items[0] : items,
          },
        ]);
      });
    } catch (error) {
      clearMappedVariables();
      logs.add(
        await parseUnknownError({
          err: error,
          context: "While searching NocoDB records",
        }),
      );
    }
  },
});
