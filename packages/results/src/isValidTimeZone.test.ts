import { describe, expect, it } from "bun:test";
import { isValidTimeZone } from "./isValidTimeZone";
import { parseFromDateFromTimeFilter } from "./timeFilter";

describe("isValidTimeZone", () => {
  it.each([
    "UTC",
    "Europe/Paris",
    "America/Argentina/Buenos_Aires",
    "+02:00",
  ])("accepts %s", (timeZone) => {
    expect(isValidTimeZone(timeZone)).toBe(true);
    expect(
      parseFromDateFromTimeFilter("today", timeZone)?.getTime(),
    ).not.toBeNaN();
  });

  it.each(["Foo/Bar", "Etc/Unknown", "GMT+2"])("rejects %s", (timeZone) => {
    expect(isValidTimeZone(timeZone)).toBe(false);
    expect(parseFromDateFromTimeFilter("today", timeZone)?.getTime()).toBeNaN();
  });
});
