import { describe, expect, it } from "bun:test";
import { getOpenAIRealtimeSpeechModel } from "./getOpenAIRealtimeSpeechModel";

describe("getOpenAIRealtimeSpeechModel", () => {
  it.each([
    { baseUrl: undefined, model: undefined },
    { baseUrl: "https://api.openai.com/v1", model: undefined },
    { baseUrl: "https://api.openai.com/v1", model: "tts-1" },
    { baseUrl: "https://api.openai.com/v1", model: "tts-1-hd" },
    { baseUrl: undefined, model: "gpt-4o-mini-tts" },
    { baseUrl: undefined, model: "gpt-4o-mini-tts-2025-12-15" },
  ])("moves retired OpenAI speech models to gpt-realtime-2.1-mini: %j", (params) => {
    expect(getOpenAIRealtimeSpeechModel(params)).toBe("gpt-realtime-2.1-mini");
  });

  it("keeps a Realtime model the bot already names", () => {
    expect(
      getOpenAIRealtimeSpeechModel({
        baseUrl: "https://api.openai.com/v1",
        model: "gpt-realtime-2.1",
      }),
    ).toBe("gpt-realtime-2.1");
  });

  it.each([
    { baseUrl: "https://api.openai.com/v1", model: "my-fine-tuned-tts" },
    { baseUrl: "https://my-resource.openai.azure.com/openai", model: "tts-1" },
    { baseUrl: "http://localhost:8880/v1", model: undefined },
    { baseUrl: "https://api.openai.com@evil.example/v1", model: "tts-1" },
    { baseUrl: "not a url", model: "tts-1" },
  ])("keeps the Speech API for other models and base URLs: %j", (params) => {
    expect(getOpenAIRealtimeSpeechModel(params)).toBeUndefined();
  });
});
