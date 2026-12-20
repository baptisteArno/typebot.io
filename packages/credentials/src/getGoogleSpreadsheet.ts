import type { LogInSession } from "@typebot.io/logs/schemas";
import { GoogleSpreadsheet } from "google-spreadsheet";
import { getCredentials } from "./getCredentials";
import {
  getGoogleSheetsAccessToken,
  SheetsReconnectRequired,
} from "./getGoogleSheetsAccessToken";

type Params = {
  spreadsheetId: string;
  credentialsId: string;
  workspaceId: string;
};

export const getGoogleSpreadsheet = async ({
  spreadsheetId,
  credentialsId,
  workspaceId,
}: Params): Promise<
  | { type: "success"; spreadsheet: GoogleSpreadsheet }
  | { type: "error"; log: LogInSession }
> => {
  const credentials = await getCredentials(credentialsId, workspaceId);
  if (!workspaceId || !credentials || credentials.type !== "google sheets")
    return {
      type: "error",
      log: {
        description: "Credentials not found",
        context: "While getting Google Spreadsheet",
      },
    };
  try {
    const token = await getGoogleSheetsAccessToken(credentialsId, credentials);
    return {
      type: "success",
      spreadsheet: new GoogleSpreadsheet(spreadsheetId, { token }),
    };
  } catch (error) {
    return {
      type: "error",
      log: {
        context: "token exchange",
        description:
          error instanceof SheetsReconnectRequired
            ? "Google Sheets access has expired. Reconnect your Google account."
            : "Sheets refresh failed. Check the connection before retrying.",
      },
    };
  }
};
