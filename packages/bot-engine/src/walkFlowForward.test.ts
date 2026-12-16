import { describe, expect, it, mock } from "bun:test";
import { BubbleBlockType } from "@typebot.io/blocks-bubbles/constants";
import { sessionStateSchema } from "@typebot.io/chat-session/schemas";
import { SessionStore } from "@typebot.io/runtime-session-store";

mock.module("@typebot.io/prisma", () => ({ default: {} }));

const { walkFlowForward } = await import("./walkFlowForward");

describe("walkFlowForward", () => {
  for (const { textBubbleContentFormat, nextQuestionContent } of [
    {
      textBubbleContentFormat: "richText",
      nextQuestionContent: {
        type: "richText",
        richText: [{ type: "p", children: [{ text: "Autre chose ?" }] }],
      },
    },
    {
      textBubbleContentFormat: "markdown",
      nextQuestionContent: { type: "markdown", markdown: "Autre chose ?" },
    },
  ] as const) {
    it(`does not send a text bubble whose only variable is empty (${textBubbleContentFormat})`, async () => {
      const state = buildStateWithEmptyAssistantMessage([
        assistantMessageBubble,
        textBubble("next-question", "Autre chose ?"),
      ]);

      const { messages } = await walkFlowForward(
        { type: "group", group: state.typebotsQueue[0].typebot.groups[0] },
        {
          version: 2,
          state,
          sessionStore: new SessionStore(),
          setVariableHistory: [],
          textBubbleContentFormat,
        },
      );

      expect(messages).toEqual([
        {
          id: "next-question",
          type: BubbleBlockType.TEXT,
          content: nextQuestionContent,
        },
      ]);
    });
  }

  it("anchors the action after an empty text bubble on the bubble the visitor last saw", async () => {
    const state = buildStateWithEmptyAssistantMessage([
      textBubble("intro", "Voici la réponse :"),
      assistantMessageBubble,
      {
        id: "redirect",
        type: "Redirect",
        options: { url: "https://typebot.io" },
      },
    ]);

    const { messages, clientSideActions } = await walkFlowForward(
      { type: "group", group: state.typebotsQueue[0].typebot.groups[0] },
      {
        version: 2,
        state,
        sessionStore: new SessionStore(),
        setVariableHistory: [],
        textBubbleContentFormat: "markdown",
      },
    );

    expect(clientSideActions).toEqual([
      {
        type: "redirect",
        redirect: { url: "https://typebot.io", isNewTab: undefined },
        lastBubbleBlockId: "intro",
      },
    ]);
    expect(messages).toEqual([
      {
        id: "intro",
        type: BubbleBlockType.TEXT,
        content: { type: "markdown", markdown: "Voici la réponse :" },
      },
    ]);
  });
});

const textBubble = (id: string, text: string) => ({
  id,
  type: "text",
  content: { richText: [{ type: "p", children: [{ text }] }] },
});

const assistantMessageBubble = textBubble(
  "assistant-message-bubble",
  "{{Réponse}}",
);

const buildStateWithEmptyAssistantMessage = (blocks: unknown[]) =>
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
              blocks,
            },
          ],
          events: [
            { id: "start", type: "start", graphCoordinates: { x: 0, y: 0 } },
          ],
          edges: [],
          variables: [
            { id: "assistant-message", name: "Réponse", value: null },
          ],
        },
      },
    ],
  });
