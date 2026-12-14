import { describe, expect, it } from "vitest";
import { whatsAppMediaFileNameSchema } from "./whatsAppMediaFileNameSchema";

describe("whatsAppMediaFileNameSchema", () => {
  it.each([
    "me",
    "me?fields=name.as(url)",
    "1234567890/../me",
    "1234567890?fields=url",
    "1234567890%2Fme",
    "1234567890.png.exe",
    "",
  ])("rejects %p", (mediaFileName) => {
    expect(whatsAppMediaFileNameSchema.safeParse(mediaFileName).success).toBe(
      false,
    );
  });

  it.each(["1234567890", "1234567890.ogg"])("accepts %p", (mediaFileName) => {
    expect(whatsAppMediaFileNameSchema.safeParse(mediaFileName).success).toBe(
      true,
    );
  });
});
