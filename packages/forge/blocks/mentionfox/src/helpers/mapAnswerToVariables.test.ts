import { describe, expect, it } from "bun:test";
import { mapAnswerToVariables } from "./mapAnswerToVariables";
import { parseToolAnswer } from "./parseToolAnswer";

const okAnswer = (text: string) => ({
  jsonrpc: "2.0",
  id: 1,
  result: { content: [{ type: "text", text }] },
});

describe("parseToolAnswer", () => {
  it("reads the text and the JSON inside it", () => {
    expect(parseToolAnswer(okAnswer('{"summary":"ok"}'))).toEqual({
      text: '{"summary":"ok"}',
      data: { summary: "ok" },
    });
  });

  it("keeps plain text that is not JSON", () => {
    expect(parseToolAnswer(okAnswer("hello"))).toEqual({
      text: "hello",
      data: undefined,
    });
  });

  it("throws on a JSON-RPC error and on a tool error", () => {
    expect(() =>
      parseToolAnswer({ jsonrpc: "2.0", id: 1, error: { message: "bad key" } }),
    ).toThrow("bad key");
    expect(() =>
      parseToolAnswer({
        result: {
          isError: true,
          content: [{ type: "text", text: "no credits" }],
        },
      }),
    ).toThrow("no credits");
  });
});

describe("mapAnswerToVariables", () => {
  const answer = {
    text: '{"summary":"ok","profile_count":1}',
    data: { summary: "ok", profile_count: 1 },
  };

  it("maps top-level fields and the whole result text", () => {
    expect(
      mapAnswerToVariables({
        answer,
        responseMapping: [
          { fieldName: "summary", variableId: "v1" },
          { fieldName: "result", variableId: "v2" },
        ],
      }),
    ).toEqual({
      variables: [
        { id: "v1", value: "ok" },
        { id: "v2", value: answer.text },
      ],
      missingFields: [],
    });
  });

  it("reports missing fields and still gives result for plain text", () => {
    expect(
      mapAnswerToVariables({
        answer: { text: "hello", data: undefined },
        responseMapping: [
          { fieldName: "nope", variableId: "v1" },
          { fieldName: "result", variableId: "v2" },
        ],
      }),
    ).toEqual({
      variables: [{ id: "v2", value: "hello" }],
      missingFields: ["nope"],
    });
  });
});
