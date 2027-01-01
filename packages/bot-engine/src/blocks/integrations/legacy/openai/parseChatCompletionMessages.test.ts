import { describe, expect, it } from "bun:test";
import { SessionStore } from "@typebot.io/runtime-session-store";
import { parseChatCompletionMessages } from "./parseChatCompletionMessages";

const parseDialogue = (startsBy: "user" | "assistant" | undefined) =>
  parseChatCompletionMessages([
    {
      id: "history",
      name: "Chat history",
      value: ["first", "second", "third", "fourth"],
    },
  ])(
    [
      {
        id: "message",
        role: "Dialogue",
        dialogueVariableId: "history",
        startsBy,
      },
    ],
    { sessionStore: new SessionStore() },
  ).messages;

describe("legacy parseChatCompletionMessages with a dialogue", () => {
  it("should alternate roles from the assistant when it starts the dialogue", () => {
    expect(parseDialogue("assistant")).toEqual([
      { role: "assistant", content: "first" },
      { role: "user", content: "second" },
      { role: "assistant", content: "third" },
      { role: "user", content: "fourth" },
    ]);
  });

  it.each([
    "user",
    undefined,
  ] as const)("should alternate roles from the user when startsBy is %p", (startsBy) => {
    expect(parseDialogue(startsBy)).toEqual([
      { role: "user", content: "first" },
      { role: "assistant", content: "second" },
      { role: "user", content: "third" },
      { role: "assistant", content: "fourth" },
    ]);
  });
});
