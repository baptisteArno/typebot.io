import { describe, expect, it } from "bun:test";
import { mapRecordsToVariables } from "./mapRecordsToVariables";
import { parseRecords } from "./parseRecords";

describe("parseRecords", () => {
  it("reads a list under a known key", () => {
    expect(parseRecords({ records: [{ a: 1 }, { a: 2 }] })).toEqual([
      { a: 1 },
      { a: 2 },
    ]);
  });

  it("treats a plain object as one record", () => {
    expect(parseRecords({ email: "a@example.com" })).toEqual([
      { email: "a@example.com" },
    ]);
  });

  it("returns no records for anything else", () => {
    expect(parseRecords("text")).toEqual([]);
    expect(parseRecords(null)).toEqual([]);
  });
});

describe("mapRecordsToVariables", () => {
  it("sets a single value for one record", () => {
    expect(
      mapRecordsToVariables({
        records: [{ email: "a@example.com" }],
        responseMapping: [{ fieldName: "email", variableId: "v1" }],
      }),
    ).toEqual({
      variables: [{ id: "v1", value: "a@example.com" }],
      missingFields: [],
    });
  });

  it("sets a list of values for many records and reads nested fields", () => {
    expect(
      mapRecordsToVariables({
        records: [{ issuer: { name: "A" } }, { issuer: { name: "B" } }],
        responseMapping: [{ fieldName: "issuer.name", variableId: "v1" }],
      }).variables,
    ).toEqual([{ id: "v1", value: ["A", "B"] }]);
  });

  it("reports fields that are missing and skips incomplete mappings", () => {
    expect(
      mapRecordsToVariables({
        records: [{ a: 1 }],
        responseMapping: [
          { fieldName: "nope", variableId: "v1" },
          { fieldName: "a" },
          { variableId: "v2" },
        ],
      }),
    ).toEqual({ variables: [], missingFields: ["nope"] });
  });
});
