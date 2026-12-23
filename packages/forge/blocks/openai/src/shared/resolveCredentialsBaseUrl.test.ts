import { describe, expect, it } from "bun:test";
import {
  blockBaseUrlError,
  resolveCredentialsBaseUrl,
} from "./resolveCredentialsBaseUrl";

const accountBaseUrl = "https://account-provider.example/v1";

describe("resolveCredentialsBaseUrl", () => {
  it.each([
    undefined,
    "",
    "https://api.openai.com/v1",
    "https://block-provider.example/v1",
  ])("uses the account's base URL when the block names %p", (blockBaseUrl) => {
    expect(
      resolveCredentialsBaseUrl({
        credentialsBaseUrl: accountBaseUrl,
        blockBaseUrl,
      }),
    ).toEqual({ baseUrl: accountBaseUrl, error: undefined });
  });

  it.each([
    undefined,
    "",
    "https://api.openai.com/v1",
  ])("keeps the default base URL when only the block names %p", (blockBaseUrl) => {
    for (const credentialsBaseUrl of [undefined, ""])
      expect(
        resolveCredentialsBaseUrl({ credentialsBaseUrl, blockBaseUrl }),
      ).toEqual({ baseUrl: undefined, error: undefined });
  });

  it.each([
    "https://block-provider.example/v1",
    "https://api.openai.com.block-provider.example/v1",
    "https://api.openai.com@block-provider.example/v1",
    "http://api.openai.com/v1",
    "not a URL",
  ])("refuses %p on the block when the account has no base URL", (blockBaseUrl) => {
    for (const credentialsBaseUrl of [undefined, ""])
      expect(
        resolveCredentialsBaseUrl({ credentialsBaseUrl, blockBaseUrl }),
      ).toEqual({ baseUrl: undefined, error: blockBaseUrlError });
  });
});
