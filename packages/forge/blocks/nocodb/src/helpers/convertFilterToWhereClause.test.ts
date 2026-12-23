import { describe, expect, it } from "bun:test";
import { convertFilterToWhereClause } from "./convertFilterToWhereClause";

describe("convertFilterToWhereClause", () => {
  it.each([
    ["Equal to", "(Name,eq,Alice)"],
    ["Not equal", "(Name,neq,Alice)"],
    ["Contains", "(Name,like,%Alice%)"],
    ["Greater than", "(Name,gt,Alice)"],
    ["Less than", "(Name,lt,Alice)"],
    ["Is set", "(Name,isnot,null)"],
    ["Is empty", "(Name,is,null)"],
    ["Starts with", "(Name,like,Alice%)"],
    ["Ends with", "(Name,like,%Alice)"],
    [undefined, "(Name,eq,Alice)"],
  ])("converts the %p operator", (operator, where) => {
    expect(
      convertFilterToWhereClause({
        comparisons: [{ input: "Name", operator, value: "Alice" }],
      }),
    ).toEqual({ status: "converted", where });
  });

  it.each([
    ["AND" as const, "(Name,eq,Alice)~and(City,eq,Paris)"],
    ["OR" as const, "(Name,eq,Alice)~or(City,eq,Paris)"],
    [undefined, "(Name,eq,Alice)~and(City,eq,Paris)"],
  ])("joins comparisons with %p", (joiner, where) => {
    expect(
      convertFilterToWhereClause({
        joiner,
        comparisons: [
          { input: "Name", operator: "Equal to", value: "Alice" },
          { input: "City", operator: "Equal to", value: "Paris" },
        ],
      }),
    ).toEqual({ status: "converted", where });
  });

  it("converts a missing or empty filter to no where clause", () => {
    const noWhere = { status: "converted" as const, where: undefined };
    expect(convertFilterToWhereClause(undefined)).toEqual(noWhere);
    expect(convertFilterToWhereClause({ comparisons: [] })).toEqual(noWhere);
  });

  it.each([
    "Acme (Paris)",
    "(Paris) Acme",
    "Dupont, Jean",
    "R&D ~ (lab)",
    "Rock ~and roll",
    'Zoé "Z" O\'Hara',
    "50%",
    "john_doe",
    "exactDate,2024-01-02",
    "today",
    " ",
  ])("keeps the value %p unchanged", (value) => {
    expect(convertName(value)).toEqual({
      status: "converted",
      where: `(Name,eq,${value})`,
    });
  });

  it("keeps a wildcard character next to searched text", () => {
    expect(convertName("50%", "Contains")).toEqual({
      status: "converted",
      where: "(Name,like,%50%%)",
    });
    expect(convertName("john_doe", "Starts with")).toEqual({
      status: "converted",
      where: "(Name,like,john_doe%)",
    });
  });

  it("still sends an absent value, which NocoDB matches with nothing", () => {
    expect(convertName(undefined)).toEqual({
      status: "converted",
      where: "(Name,eq,undefined)",
    });
  });

  it.each([
    undefined,
    "",
  ])("refuses Not equal without a value, which would match every record: %p", (value) => {
    expect(
      convertFilterToWhereClause({
        comparisons: [{ input: "Name", operator: "Not equal", value }],
      }),
    ).toEqual({
      status: "refused",
      reason: expect.stringContaining('Give "Not equal" a value'),
    });
  });

  it("keeps parentheses in a field name", () => {
    expect(
      convertFilterToWhereClause({
        comparisons: [{ input: "Price (EUR)", value: "10" }],
      }),
    ).toEqual({ status: "converted", where: "(Price (EUR),eq,10)" });
  });

  describe.each([
    "Equal to",
    "Not equal",
    "Contains",
    "Greater than",
    "Less than",
    "Starts with",
    "Ends with",
  ])("with the %p operator", (operator) => {
    it.each([
      "a~and(b",
      "a~or(b",
      "a~not(b",
      "a~andnot(b",
      "a~ornot(b",
      "a((b",
      "a(~b",
      "a\nb",
      "a\rb",
      "a\u2028b",
      "a\u2029b",
    ])("refuses filter syntax in the value %p", (value) => {
      expect(convertName(value, operator)).toEqual({
        status: "refused",
        reason: expect.stringContaining("Remove line breaks"),
      });
    });

    it.each([
      "null",
      "null,a",
      ",",
      "exactDate",
      "exactDate,",
      "daysAgo,",
      "hoursFromNow,",
    ])("refuses the value %p, which NocoDB can ignore", (value) => {
      expect(convertName(value, operator)).toEqual({
        status: "refused",
        reason: expect.stringContaining("ignore the comparison"),
      });
    });
  });

  it.each([
    ["Contains", "%"],
    ["Contains", "_"],
    ["Starts with", "%a"],
    ["Starts with", "_a"],
    ["Ends with", "a%"],
    ["Ends with", "a_"],
  ])("refuses a wildcard where %p expects text: %p", (operator, value) => {
    expect(convertName(value, operator)).toEqual({
      status: "refused",
      reason: expect.stringContaining('Replace the "%" or "_"'),
    });
  });

  it.each([
    "Contains",
    "Starts with",
  ])("refuses a backslash before the wildcard that %p appends", (operator) => {
    expect(convertName("Acme\\", operator)).toEqual({
      status: "refused",
      reason: expect.stringContaining('Remove the "\\"'),
    });
  });

  it("keeps a trailing backslash when no wildcard follows it", () => {
    expect(convertName("Acme\\", "Ends with").status).toBe("converted");
    expect(convertName("Acme\\").status).toBe("converted");
  });

  it.each([
    undefined,
    "",
    "(Name",
    "~Name",
    "Name,eq",
    "Na\nme",
    "a~or(b",
  ])("refuses the field %p", (input) => {
    expect(
      convertFilterToWhereClause({
        comparisons: [{ input, operator: "Equal to", value: "Alice" }],
      }).status,
    ).toBe("refused");
  });

  it.each([
    "Is set",
    "Is empty",
  ])("ignores the unused value of the %p operator", (operator) => {
    expect(convertName("a((b", operator).status).toBe("converted");
  });

  it.each([
    ["first", 0],
    ["last", 1],
  ])("refuses the whole filter when only the %s comparison is refused", (_position, refusedIndex) => {
    expect(
      convertFilterToWhereClause({
        joiner: "OR",
        comparisons: [0, 1].map((index) => ({
          input: "Name",
          operator: "Equal to",
          value: index === refusedIndex ? "a\nb" : "Alice",
        })),
      }).status,
    ).toBe("refused");
  });
});

const convertName = (value: string | undefined, operator = "Equal to") =>
  convertFilterToWhereClause({
    comparisons: [{ input: "Name", operator, value }],
  });
