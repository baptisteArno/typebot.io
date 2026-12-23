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

  for (const { name, waitForEvent } of [
    { name: "has no wait for event setting", waitForEvent: undefined },
    { name: "has wait for event disabled", waitForEvent: { isEnabled: false } },
  ]) {
    it(`resumes the parent bot when the linked bot ends on an embed that ${name}`, async () => {
      const { messages, newSessionState } =
        await walkLinkedBotEndingOnEmbed(waitForEvent);

      expect(messages.map((message) => message.id)).toEqual([
        "linked-bot-embed",
        "parent-bot-text",
      ]);
      expect(newSessionState.typebotsQueue.map((q) => q.typebot.id)).toEqual([
        "parent-bot",
      ]);
      expect(newSessionState.currentBlockId).toBeUndefined();
    });
  }

  it("keeps waiting in the linked bot when it ends on an embed that waits for an event", async () => {
    const { messages, newSessionState } = await walkLinkedBotEndingOnEmbed({
      isEnabled: true,
      name: "done",
    });

    expect(messages.map((message) => message.id)).toEqual(["linked-bot-embed"]);
    expect(newSessionState.typebotsQueue.map((q) => q.typebot.id)).toEqual([
      "linked-bot",
      "parent-bot",
    ]);
    expect(newSessionState.currentBlockId).toBe("linked-bot-embed");
  });
});

const walkLinkedBotEndingOnEmbed = (
  waitForEvent: { isEnabled: boolean; name?: string } | undefined,
) => {
  const state = buildStateInsideLinkedBot([
    {
      id: "linked-bot-embed",
      type: "embed",
      content: { url: "https://typebot.io", waitForEvent },
    },
  ]);

  return walkFlowForward(
    { type: "group", group: state.typebotsQueue[0].typebot.groups[0] },
    {
      version: 2,
      state,
      sessionStore: new SessionStore(),
      setVariableHistory: [],
      textBubbleContentFormat: "richText",
    },
  );
};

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

const buildStateInsideLinkedBot = (linkedBotBlocks: unknown[]) =>
  sessionStateSchema.parse({
    version: "3",
    workspaceId: "workspace",
    typebotsQueue: [
      {
        resultId: "result",
        answers: [],
        isMergingWithParent: true,
        queuedEdgeIds: ["after-link-edge"],
        typebot: {
          id: "linked-bot",
          version: "6.1",
          groups: [
            {
              id: "linked-bot-group",
              title: "Linked bot",
              graphCoordinates: { x: 0, y: 0 },
              blocks: linkedBotBlocks,
            },
          ],
          events: [
            { id: "start", type: "start", graphCoordinates: { x: 0, y: 0 } },
          ],
          edges: [],
          variables: [],
        },
      },
      {
        resultId: "result",
        answers: [],
        typebot: {
          id: "parent-bot",
          version: "6.1",
          groups: [
            {
              id: "parent-bot-group",
              title: "Parent bot",
              graphCoordinates: { x: 0, y: 0 },
              blocks: [textBubble("parent-bot-text", "Back in the parent bot")],
            },
          ],
          events: [
            { id: "start", type: "start", graphCoordinates: { x: 0, y: 0 } },
          ],
          edges: [
            {
              id: "after-link-edge",
              from: { blockId: "typebot-link" },
              to: { groupId: "parent-bot-group" },
            },
          ],
          variables: [],
        },
      },
    ],
  });
