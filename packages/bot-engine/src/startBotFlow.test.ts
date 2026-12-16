import { describe, expect, it, mock } from "bun:test";
import { sessionStateSchema } from "@typebot.io/chat-session/schemas";
import { SessionStore } from "@typebot.io/runtime-session-store";

mock.module("@typebot.io/prisma", () => ({ default: {} }));

const { startBotFlow } = await import("./startBotFlow");

describe("startBotFlow", () => {
  it("answers a first message with nothing when the bot ends on a text bubble whose only variable is empty", async () => {
    const { messages, input, newSessionState } = await startBotFlow({
      version: 2,
      message: { type: "text", text: "Bonjour" },
      state: buildStateOfBotEndingOnEmptyAssistantMessage(),
      textBubbleContentFormat: "richText",
      sessionStore: new SessionStore(),
    });

    expect(messages).toEqual([]);
    expect(input).toBeUndefined();
    expect(newSessionState.currentBlockId).toBeUndefined();
  });
});

const buildStateOfBotEndingOnEmptyAssistantMessage = () =>
  sessionStateSchema.parse({
    version: "3",
    workspaceId: "workspace",
    typebotsQueue: [
      {
        resultId: "result",
        answers: [],
        typebot: {
          id: "bot",
          version: "6.1",
          groups: [
            {
              id: "group",
              title: "Réponse",
              graphCoordinates: { x: 0, y: 0 },
              blocks: [
                {
                  id: "assistant-message-bubble",
                  type: "text",
                  content: {
                    richText: [
                      { type: "p", children: [{ text: "{{Réponse}}" }] },
                    ],
                  },
                },
              ],
            },
          ],
          events: [
            {
              id: "start",
              type: "start",
              graphCoordinates: { x: 0, y: 0 },
              outgoingEdgeId: "start-edge",
            },
          ],
          edges: [
            {
              id: "start-edge",
              from: { eventId: "start" },
              to: { groupId: "group" },
            },
          ],
          variables: [
            { id: "assistant-message", name: "Réponse", value: null },
          ],
        },
      },
    ],
  });
