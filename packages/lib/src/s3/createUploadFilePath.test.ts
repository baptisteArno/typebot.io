import { describe, expect, it } from "bun:test";
import {
  createUploadFileName,
  createUploadFilePath,
  createUploadSlotFilePath,
  isUnsafeUploadFileType,
  normalizeUploadFileType,
  parseUploadPathSegment,
  resolveStoredUploadFileType,
  resolveUploadFileType,
} from "./createUploadFilePath";

describe("createUploadFilePath", () => {
  it("creates a server-generated file name with the MIME-derived extension", () => {
    const fileName = createUploadFileName("image/png");

    expect(fileName.endsWith(".png")).toBe(true);
    expect(fileName).not.toContain("/");
    expect(fileName).not.toContain("payload");
  });

  it("uses the WebM extension for audio/webm uploads", () => {
    const fileName = createUploadFileName("audio/webm");

    expect(fileName.endsWith(".webm")).toBe(true);
  });

  it.each([
    ["text/plain", ".txt"],
    ["text/csv", ".csv"],
  ])("names a %s upload with the extension %s", (fileType, extension) => {
    expect(createUploadFileName(fileType).endsWith(extension)).toBe(true);
  });

  it("prefixes the generated name with the sanitized original name", () => {
    const fileName = createUploadFileName(
      "application/pdf",
      "Facture 2026 (final).pdf",
    );

    expect(fileName.startsWith("Facture_2026_final_.pdf__")).toBe(true);
    expect(fileName.endsWith(".pdf")).toBe(true);
    expect(fileName.split("__").pop()).toMatch(/^[a-z0-9]+\.pdf$/);
  });

  it("keeps the MIME-derived extension over the original one", () => {
    const fileName = createUploadFileName("image/png", "evil.svg");

    expect(fileName.startsWith("evil.svg__")).toBe(true);
    expect(fileName.endsWith(".png")).toBe(true);
  });

  it("drops directories and traversal from the original name", () => {
    const fileName = createUploadFileName(
      "image/png",
      "../../etc/pass/../avatar.png",
    );

    expect(fileName.startsWith("avatar.png__")).toBe(true);
    expect(fileName).not.toContain("/");
    expect(fileName).not.toContain("..");
  });

  it("falls back to the generated name when the original name sanitizes to nothing", () => {
    const fileName = createUploadFileName("image/png", " .. ");

    expect(fileName).not.toContain("__");
    expect(fileName.endsWith(".png")).toBe(true);
  });

  it("creates a path under the provided server prefix", () => {
    const filePath = createUploadFilePath({
      prefix: "public/tmp/typebots/typebot-id/blocks/block-id",
      fileType: "application/pdf",
    });

    expect(
      filePath.startsWith("public/tmp/typebots/typebot-id/blocks/block-id/"),
    ).toBe(true);
    expect(filePath.endsWith(".pdf")).toBe(true);
  });

  it("creates a stable slot path without trusting nested path segments", () => {
    expect(
      createUploadSlotFilePath({
        prefix: "public/users/user-id",
        fileName: "avatar",
      }),
    ).toBe("public/users/user-id/avatar");

    expect(() =>
      createUploadSlotFilePath({
        prefix: "public/users/user-id",
        fileName: "avatar/evil.png",
      }),
    ).toThrow("Invalid upload path segment");
  });

  it("normalizes content types before policy validation", () => {
    expect(normalizeUploadFileType("Text/HTML; charset=utf-8")).toBe(
      "text/html",
    );
    expect(resolveUploadFileType(undefined)).toBe("application/octet-stream");
  });

  it("flags active web content types as unsafe", () => {
    expect(isUnsafeUploadFileType("image/svg+xml")).toBe(true);
    expect(isUnsafeUploadFileType("application/javascript")).toBe(true);
    expect(isUnsafeUploadFileType("image/png")).toBe(false);
  });

  it("stores active web content under a generic type", () => {
    expect(resolveStoredUploadFileType("image/svg+xml")).toBe(
      "application/octet-stream",
    );
    expect(resolveStoredUploadFileType("image/png")).toBe("image/png");
  });

  it("rejects unsafe upload path segments", () => {
    expect(parseUploadPathSegment(" icon ")).toBe("icon");
    expect(parseUploadPathSegment("bubble-icon.png")).toBe("bubble-icon.png");
    expect(() => parseUploadPathSegment("../avatar")).toThrow(
      "Invalid upload path segment",
    );
    expect(() => parseUploadPathSegment("avatar/evil")).toThrow(
      "Invalid upload path segment",
    );
  });
});
