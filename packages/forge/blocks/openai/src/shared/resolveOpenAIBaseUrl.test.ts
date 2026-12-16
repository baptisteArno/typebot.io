import { afterEach, describe, expect, it } from "bun:test";
import { resolveOpenAIBaseUrl } from "./resolveOpenAIBaseUrl";

const originalOpenAIBaseUrl = process.env.OPENAI_BASE_URL;

afterEach(() => {
  if (originalOpenAIBaseUrl === undefined) delete process.env.OPENAI_BASE_URL;
  else process.env.OPENAI_BASE_URL = originalOpenAIBaseUrl;
});

describe("resolveOpenAIBaseUrl", () => {
  it.each([
    { baseUrl: undefined, expected: "https://proxy.example/v1" },
    { baseUrl: "", expected: "" },
    {
      baseUrl: "https://custom.example/v1",
      expected: "https://custom.example/v1",
    },
  ])("resolves %j against OPENAI_BASE_URL like the OpenAI SDK", ({
    baseUrl,
    expected,
  }) => {
    process.env.OPENAI_BASE_URL = " https://proxy.example/v1 ";

    expect(resolveOpenAIBaseUrl(baseUrl)).toBe(expected);
  });
});
