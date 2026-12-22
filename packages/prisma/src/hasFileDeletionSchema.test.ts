import { afterAll, beforeEach, expect, it, mock } from "bun:test";

const databaseUrl = process.env.DATABASE_URL;
let columns: [table: string, column: string][];

// Answers like PlanetScale, whose driver adapter returns
// information_schema.table_name as bytes when it is selected directly.
mock.module("./index", () => ({
  default: {
    $queryRaw: async (strings: TemplateStringsArray) => {
      const selectsBinaryTableName = /(SELECT|,)\s*table_name\b/.test(
        strings.join("?"),
      );
      return columns.map(([table, column]) => ({
        table_name: selectsBinaryTableName
          ? new TextEncoder().encode(table)
          : table,
        column_name: column,
      }));
    },
  },
}));
const { hasFileDeletionSchema } = await import("./hasFileDeletionSchema");

beforeEach(() => {
  process.env.DATABASE_URL = "mysql://local/typebot";
});
afterAll(() => {
  if (databaseUrl) process.env.DATABASE_URL = databaseUrl;
  else delete process.env.DATABASE_URL;
});

it("recognizes the schema before and after the migration on PlanetScale", async () => {
  columns = [["Typebot", "id"]];
  expect(await hasFileDeletionSchema()).toBe(false);
  columns = [
    ["Typebot", "id"],
    ["Typebot", "resultsExportVersion"],
    ["PendingFileDeletion", "id"],
  ];
  expect(await hasFileDeletionSchema()).toBe(true);
});

it("refuses a half-applied migration", async () => {
  columns = [
    ["Typebot", "id"],
    ["Typebot", "resultsExportVersion"],
  ];
  await expect(hasFileDeletionSchema()).rejects.toThrow(
    "Cannot determine file deletion schema",
  );
});
