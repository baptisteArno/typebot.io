import { describe, expect, it } from "bun:test";

process.env.SKIP_ENV_CHECK = "true";

const { parseChatCompletionMessages } = await import(
  "./parseChatCompletionMessages"
);

const parseDialogue = (startsBy: "user" | "assistant" | undefined) =>
  parseChatCompletionMessages({
    messages: [{ role: "Dialogue", dialogueVariableId: "history", startsBy }],
    isVisionEnabled: false,
    shouldDownloadImages: false,
    variables: {
      list: () => [],
      get: () => ["first", "second", "third", "fourth"],
      set: () => undefined,
    },
  });

describe("parseChatCompletionMessages with a dialogue", () => {
  it("should alternate roles from the assistant when it starts the dialogue", async () => {
    expect(await parseDialogue("assistant")).toEqual([
      { role: "assistant", content: "first" },
      { role: "user", content: "second" },
      { role: "assistant", content: "third" },
      { role: "user", content: "fourth" },
    ]);
  });

  it.each([
    "user",
    undefined,
  ] as const)("should alternate roles from the user when startsBy is %p", async (startsBy) => {
    expect(await parseDialogue(startsBy)).toEqual([
      { role: "user", content: "first" },
      { role: "assistant", content: "second" },
      { role: "user", content: "third" },
      { role: "assistant", content: "fourth" },
    ]);
  });
});
