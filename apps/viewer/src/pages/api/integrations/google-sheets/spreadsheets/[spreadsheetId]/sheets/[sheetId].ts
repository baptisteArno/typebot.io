import { GoogleSheetsAction } from "@typebot.io/blocks-integrations/googleSheets/constants";
import { saveErrorLog } from "@typebot.io/bot-engine/logs/saveErrorLog";
import { saveSuccessLog } from "@typebot.io/bot-engine/logs/saveSuccessLog";
import {
  ComparisonOperators,
  LogicalOperator,
} from "@typebot.io/conditions/constants";
import { getGoogleSpreadsheet } from "@typebot.io/credentials/getGoogleSpreadsheet";
import {
  badRequest,
  initMiddleware,
  methodNotAllowed,
  notFound,
} from "@typebot.io/lib/api/utils";
import { isDefined } from "@typebot.io/lib/utils";
import Cors from "cors";
import type { GoogleSpreadsheetRow } from "google-spreadsheet";
import type { NextApiRequest, NextApiResponse } from "next";
import { getPublishedSheetsOperation } from "@/features/results/getPublishedSheetsOperation";
import { getResultIdFromWriteKey } from "@/features/results/resultWriteKey";

const cors = initMiddleware(Cors());

const handler = async (req: NextApiRequest, res: NextApiResponse) => {
  await cors(req, res);
  if (req.method !== "POST") return methodNotAllowed(res);
  const { spreadsheetId, sheetId } = req.query;
  if (typeof spreadsheetId !== "string" || typeof sheetId !== "string")
    return badRequest(res);
  const operation = await getPublishedSheetsOperation({
    body: req.body,
    spreadsheetId,
    sheetId,
  });
  if (!operation) return notFound(res);
  const {
    action,
    workspaceId,
    credentialsId,
    resultWriteKey,
    values,
    referenceCell,
    filter,
  } = operation;
  const resultId = getResultIdFromWriteKey(resultWriteKey);
  const doc = await getGoogleSpreadsheet({
    credentialsId,
    spreadsheetId,
    workspaceId,
  });
  if (doc.type === "error") return notFound(res);
  try {
    await doc.spreadsheet.loadInfo();
    const sheet = doc.spreadsheet.sheetsById[Number(sheetId)];
    if (!sheet) return notFound(res);
    if (action === GoogleSheetsAction.INSERT_ROW && values) {
      await sheet.addRow(values);
      await saveSuccessLog({ resultId, message: "Successfully inserted row" });
      return res.send({ message: "Success" });
    }
    const rows = await sheet.getRows();
    if (action === GoogleSheetsAction.UPDATE_ROW && referenceCell && values) {
      const row = rows.find(
        (row) => row.get(referenceCell.column) === referenceCell.value,
      );
      if (!row) return notFound(res, "Couldn't find row to update");
      for (const [key, value] of Object.entries(values)) row.set(key, value);
      await row.save();
      await saveSuccessLog({ resultId, message: "Successfully updated row" });
      return res.send({ message: "Success" });
    }
    const columns =
      typeof operation.columns === "string"
        ? [operation.columns]
        : operation.columns;
    if (action !== GoogleSheetsAction.GET || !columns) return badRequest(res);
    const filteredRows = rows.filter((row) =>
      referenceCell
        ? row.get(referenceCell.column) === referenceCell.value
        : filter && matchFilter(row, filter),
    );
    if (!filteredRows.length) {
      await saveErrorLog({ resultId, message: "Couldn't find reference cell" });
      return notFound(res, "Couldn't find reference cell");
    }
    const selectedRows = selectRows(filteredRows, operation.totalRowsToExtract);
    const response = {
      rows: selectedRows.map((row) =>
        Object.fromEntries(columns.map((column) => [column, row.get(column)])),
      ),
    };
    await saveSuccessLog({
      resultId,
      message: "Successfully fetched spreadsheet data",
    });
    return res.status(200).send(response);
  } catch {
    await saveErrorLog({ resultId, message: "Google Sheets request failed" });
    return res.status(500).send({ message: "Google Sheets request failed" });
  }
};

const selectRows = (
  rows: GoogleSpreadsheetRow[],
  selection: "First" | "Last" | "Random" | "All" | undefined,
) => {
  switch (selection) {
    case "First":
      return rows.slice(0, 1);
    case "Last":
      return rows.slice(-1);
    case "Random":
      return [rows[Math.floor(Math.random() * rows.length)]];
    default:
      return rows;
  }
};

const matchFilter = (
  row: GoogleSpreadsheetRow,
  filter: NonNullable<
    NonNullable<
      Awaited<ReturnType<typeof getPublishedSheetsOperation>>
    >["filter"]
  >,
) => {
  const matches = (comparison: (typeof filter.comparisons)[number]) =>
    matchComparison(
      row.get(comparison.column),
      comparison.comparisonOperator,
      comparison.value,
    ) === true;
  return filter.logicalOperator === LogicalOperator.AND
    ? filter.comparisons.every(matches)
    : filter.comparisons.some(matches);
};

const matchComparison = (
  inputValue?: string,
  comparisonOperator?: ComparisonOperators,
  value?: string,
) => {
  if (!inputValue || !comparisonOperator || !value) return false;
  switch (comparisonOperator) {
    case ComparisonOperators.CONTAINS: {
      return inputValue.toLowerCase().includes(value.toLowerCase());
    }
    case ComparisonOperators.EQUAL: {
      return inputValue === value;
    }
    case ComparisonOperators.NOT_EQUAL: {
      return inputValue !== value;
    }
    case ComparisonOperators.GREATER: {
      return Number.parseFloat(inputValue) > Number.parseFloat(value);
    }
    case ComparisonOperators.LESS: {
      return Number.parseFloat(inputValue) < Number.parseFloat(value);
    }
    case ComparisonOperators.IS_SET: {
      return isDefined(inputValue) && inputValue.length > 0;
    }
  }
};

export default handler;
