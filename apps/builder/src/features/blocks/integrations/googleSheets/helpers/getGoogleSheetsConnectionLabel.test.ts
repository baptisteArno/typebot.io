import { expect, it } from "bun:test";
import { getGoogleSheetsConnectionLabel } from "./getGoogleSheetsConnectionLabel";

it("distinguishes Sheets connections even when the last six characters collide", () => {
  const first = { id: "first-123456", name: "julie@example.com" };
  const second = { id: "second-123456", name: "Julie@example.com" };
  const third = { id: "third-654321", name: first.name };
  expect(getGoogleSheetsConnectionLabel(first, [first])).toBe(first.name);
  const all = [first, second, third];
  expect(getGoogleSheetsConnectionLabel(first, all)).toContain("#first-123456");
  expect(getGoogleSheetsConnectionLabel(second, all)).toContain(
    "#second-123456",
  );
  expect(getGoogleSheetsConnectionLabel(third, all)).toContain("#654321");
});
