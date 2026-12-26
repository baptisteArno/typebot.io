import { beforeEach, expect, it, mock } from "bun:test";
import { createHash } from "node:crypto";
import type { NextApiRequest, NextApiResponse } from "next";

let loggedResultIds: (string | undefined)[];

const saveLog = async ({ resultId }: { resultId?: string }) => {
  if (resultId) loggedResultIds.push(resultId);
};

mock.module("isolated-vm", () => ({
  default: {},
  Isolate: class {},
  Reference: class {},
}));
mock.module("@typebot.io/bot-engine/logs/saveLog", () => ({ saveLog }));
mock.module("@typebot.io/bot-engine/logs/saveSuccessLog", () => ({
  saveSuccessLog: saveLog,
}));
mock.module("@typebot.io/bot-engine/logs/saveErrorLog", () => ({
  saveErrorLog: saveLog,
}));
mock.module("@/features/results/getPublishedSheetsOperation", () => ({
  getPublishedSheetsOperation: async ({ body }: { body: object }) => ({
    ...body,
    workspaceId: "workspace",
  }),
}));
mock.module("@typebot.io/credentials/getGoogleSpreadsheet", () => ({
  getGoogleSpreadsheet: async () => ({
    type: "success",
    spreadsheet: {
      loadInfo: async () => {},
      sheetsById: { 0: { addRow: async () => {} } },
    },
  }),
}));
mock.module(
  "@typebot.io/bot-engine/blocks/integrations/httpRequest/executeHttpRequestBlock",
  () => ({
    parseHttpRequestAttributes: async () => ({}),
    executeHttpRequest: async () => ({
      response: { statusCode: 200 },
      logs: [{ status: "success", description: "Done" }],
    }),
  }),
);
mock.module(
  "@typebot.io/bot-engine/blocks/integrations/httpRequest/parseSampleResult",
  () => ({ parseSampleResult: () => async () => ({}) }),
);
mock.module(
  "@typebot.io/bot-engine/blocks/logic/typebotLink/fetchLinkedChildTypebots",
  () => ({ fetchLinkedChildTypebots: () => async () => [] }),
);
mock.module(
  "@typebot.io/bot-engine/blocks/logic/typebotLink/fetchLinkedParentTypebots",
  () => ({ fetchLinkedParentTypebots: async () => [] }),
);
mock.module("@typebot.io/runtime-session-store", () => ({
  getSessionStore: () => ({}),
  deleteSessionStore: () => {},
}));
mock.module("@/helpers/authenticateUser", () => ({
  authenticateUser: async () => undefined,
}));
mock.module("@typebot.io/prisma", () => ({
  default: {
    typebot: {
      findUnique: async () => ({
        id: "bot",
        variables: [],
        webhooks: [],
        groups: [
          {
            id: "group",
            blocks: [
              { id: "block", type: "Webhook", options: { webhook: {} } },
            ],
          },
        ],
      }),
    },
  },
}));

const { default: executeWebhook } = await import(
  "@/pages/api/typebots/[typebotId]/blocks/[blockId]/executeWebhook"
);
const { default: runSheetsAction } = await import(
  "@/pages/api/integrations/google-sheets/spreadsheets/[spreadsheetId]/sheets/[sheetId]"
);

const routes = {
  webhook: {
    handler: executeWebhook,
    query: { typebotId: "bot", blockId: "block", resultId: "other-result" },
    body: {
      variables: [],
      resultValues: { answers: [] },
      parentTypebotIds: [],
    },
  },
  "Google Sheets": {
    handler: runSheetsAction,
    query: { spreadsheetId: "spreadsheet", sheetId: "0" },
    body: {
      action: "Insert a row",
      resultId: "other-result",
      values: { Name: "Jane" },
    },
  },
};

const run = async (
  { handler, query, body }: (typeof routes)[keyof typeof routes],
  resultWriteKeyField: { resultWriteKey?: string },
) => {
  let status = 200;
  const res = {
    getHeader: () => undefined,
    setHeader: () => {},
    status: (code: number) => {
      status = code;
      return res;
    },
    send: () => {},
    json: () => {},
  };
  await handler(
    {
      method: "POST",
      headers: {},
      query,
      body: { ...body, ...resultWriteKeyField },
    } as unknown as NextApiRequest,
    res as unknown as NextApiResponse,
  );
  return status;
};

beforeEach(() => {
  loggedResultIds = [];
});

it.each(["webhook", "Google Sheets"] as const)(
  "the %s route logs only to the result whose write key the page sends",
  async (name) => {
    expect(await run(routes[name], {})).toBe(200);
    expect(loggedResultIds).toEqual([]);

    expect(await run(routes[name], { resultWriteKey: "write-key" })).toBe(200);
    expect(loggedResultIds).toEqual([
      createHash("sha256").update("write-key").digest("hex"),
    ]);
  },
);
