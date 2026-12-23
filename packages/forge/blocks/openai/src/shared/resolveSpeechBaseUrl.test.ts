import { describe, expect, it } from "bun:test";
import { blockBaseUrlError } from "./resolveCredentialsBaseUrl";
import { resolveSpeechBaseUrl } from "./resolveSpeechBaseUrl";

const accountBaseUrl = "https://account-provider.example/v1";
const blockBaseUrl = "https://block-provider.example/v1";

describe("resolveSpeechBaseUrl", () => {
  it.each([
    { blockBaseUrl: undefined, expected: undefined },
    {
      blockBaseUrl: "https://api.openai.com/v1",
      expected: "https://api.openai.com/v1",
    },
    {
      blockBaseUrl: "https://api.openai.com/v1/files?x=",
      expected: "https://api.openai.com/v1",
    },
  ])("keeps speech on OpenAI's own API: %j", ({ blockBaseUrl, expected }) => {
    expect(
      resolveSpeechBaseUrl({
        credentialsBaseUrl: accountBaseUrl,
        blockBaseUrl,
      }),
    ).toEqual({ baseUrl: expected, error: undefined });
  });

  it("uses the account's base URL when the block names another provider", () => {
    expect(
      resolveSpeechBaseUrl({
        credentialsBaseUrl: accountBaseUrl,
        blockBaseUrl,
      }),
    ).toEqual({ baseUrl: accountBaseUrl, error: undefined });
  });

  it("refuses another provider when the account has no base URL", () => {
    expect(
      resolveSpeechBaseUrl({ credentialsBaseUrl: undefined, blockBaseUrl }),
    ).toEqual({ baseUrl: undefined, error: blockBaseUrlError });
  });
});
