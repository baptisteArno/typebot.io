import { beforeEach, expect, it, mock } from "bun:test";

let publishedVersion: string | null;
let linkedVersion: string | null;

const sheetsBlock = {
  id: "sheets",
  type: "Google Sheets",
  options: {
    action: "Get data from sheet",
    credentialsId: "google",
    spreadsheetId: "spreadsheet",
    sheetId: "0",
    referenceCell: { id: "cell", column: "Email", value: "{{Email}}" },
    cellsToExtract: [{ id: "cell", column: "Name" }],
  },
};

mock.module("@typebot.io/prisma", () => ({
  default: {
    result: {
      findFirst: async ({
        where,
      }: {
        where: {
          id: string;
          typebot: { publishedTypebot: { version: null } };
        };
      }) =>
        where.typebot.publishedTypebot.version === publishedVersion
          ? {
              id: where.id,
              typebot: {
                id: "bot",
                workspaceId: "workspace",
                publishedTypebot: {
                  typebotId: "bot",
                  groups: [
                    {
                      blocks: [
                        {
                          id: "link",
                          type: "Typebot link",
                          options: { typebotId: "linked-bot" },
                        },
                      ],
                    },
                  ],
                },
              },
            }
          : null,
    },
    publicTypebot: {
      findMany: async ({ where }: { where: { version: null } }) =>
        where.version === linkedVersion
          ? [
              {
                typebotId: "linked-bot",
                groups: [{ blocks: [sheetsBlock] }],
                typebot: { workspaceId: "workspace" },
              },
            ]
          : [],
    },
  },
}));

const { getPublishedSheetsOperation } = await import(
  "@/features/results/getPublishedSheetsOperation"
);

const readRow = () =>
  getPublishedSheetsOperation({
    spreadsheetId: "spreadsheet",
    sheetId: "0",
    body: {
      resultId: "result",
      credentialsId: "google",
      action: "Get data from sheet",
      columns: ["Name"],
      referenceCell: { column: "Email", value: "jane@example.org" },
    },
  });

beforeEach(() => {
  publishedVersion = null;
  linkedVersion = null;
});

it("runs the sheet block of a bot of the first engine, even linked", async () => {
  expect(await readRow()).toMatchObject({
    workspaceId: "workspace",
    columns: ["Name"],
    totalRowsToExtract: "All",
  });
});

it("doesn't run the sheet block of a bot of the current engine", async () => {
  publishedVersion = "6.1";
  expect(await readRow()).toBeUndefined();
});

it("doesn't run the sheet block of a linked bot of the current engine", async () => {
  linkedVersion = "6.1";
  expect(await readRow()).toBeUndefined();
});
