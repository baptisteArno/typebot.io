import { BubbleBlockType } from "@typebot.io/blocks-bubbles/constants";
import { InputBlockType } from "@typebot.io/blocks-inputs/constants";
import type { ClientSideAction } from "@typebot.io/chat-api/clientSideAction";
import type { ContinueChatResponse } from "@typebot.io/chat-api/schemas";
import { sessionStateSchema } from "@typebot.io/chat-session/schemas";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { WhatsAppSendingMessage } from "./schemas";
import { sendChatReplyToWhatsApp } from "./sendChatReplyToWhatsApp";

const { sentMessages } = vi.hoisted(() => ({
  sentMessages: [] as { message: WhatsAppSendingMessage; sentAt: number }[],
}));

vi.mock("@typebot.io/env", () => ({
  env: { WHATSAPP_INTERACTIVE_GROUP_SIZE: 3 },
}));
vi.mock("./sendWhatsAppMessage", () => ({
  sendWhatsAppMessage: async ({
    message,
  }: {
    message: WhatsAppSendingMessage;
  }) => {
    sentMessages.push({ message, sentAt: Date.now() });
  },
}));

const redirectUrl = "https://example.com/offer";

beforeEach(() => {
  vi.useFakeTimers({ now: 0 });
  sentMessages.length = 0;
});

afterEach(() => {
  vi.useRealTimers();
});

describe("text followed by buttons", () => {
  it("merges the text into the buttons message when no action is anchored on it", async () => {
    await sendReply({ messages: [introMessage], input: buttonsInput });

    expect(getVisibleMessages()).toEqual(["Intro [Yes]"]);
  });

  it("sends the intro, the redirect link, then the buttons", async () => {
    await sendReply({
      messages: [introMessage],
      input: buttonsInput,
      clientSideActions: [redirectAfter(introMessage.id)],
    });

    expect(getVisibleMessages()).toEqual(["Intro", redirectUrl, "― [Yes]"]);
  });

  it("sends the intro, the redirect link, then the multiple choice buttons", async () => {
    await sendReply({
      messages: [introMessage],
      input: { ...buttonsInput, options: { isMultipleChoice: true } },
      clientSideActions: [redirectAfter(introMessage.id)],
    });

    expect(getVisibleMessages()).toEqual(["Intro", redirectUrl, "1. Yes"]);
  });

  it("waits between the intro and the buttons", async () => {
    await sendReply({
      messages: [introMessage],
      input: buttonsInput,
      clientSideActions: [
        {
          type: "wait",
          wait: { secondsToWaitFor: 3 },
          lastBubbleBlockId: introMessage.id,
        },
      ],
    });

    expect(getVisibleMessages()).toEqual(["Intro", "― [Yes]"]);
    expect(sentMessages.map(({ sentAt }) => sentAt)).toEqual([0, 3000]);
  });

  it("waits for the webhook after the intro instead of sending the buttons", async () => {
    const result = await sendReply({
      messages: [introMessage],
      input: buttonsInput,
      clientSideActions: [listenForWebhookAfter(introMessage.id)],
    });

    expect(getVisibleMessages()).toEqual(["Intro"]);
    expect(result).toEqual({ type: "shouldWaitForWebhook" });
  });

  it("still merges the text when the anchored action does nothing on WhatsApp", async () => {
    await sendReply({
      messages: [introMessage],
      input: buttonsInput,
      clientSideActions: [
        {
          type: "scriptToExecute",
          scriptToExecute: { content: "console.log('hi')", args: [] },
          lastBubbleBlockId: introMessage.id,
        },
        {
          type: "redirect",
          redirect: { url: "" },
          lastBubbleBlockId: introMessage.id,
        },
      ],
    });

    expect(getVisibleMessages()).toEqual(["Intro [Yes]"]);
  });

  it("still merges the text when the redirect is anchored on an earlier text", async () => {
    await sendReply({
      messages: [welcomeMessage, introMessage],
      input: buttonsInput,
      clientSideActions: [redirectAfter(welcomeMessage.id)],
    });

    expect(getVisibleMessages()).toEqual([
      "Welcome",
      redirectUrl,
      "Intro [Yes]",
    ]);
  });

  it("sends the redirect link once when a loop repeats the text", async () => {
    await sendReply({
      messages: [introMessage, introMessage],
      input: buttonsInput,
      clientSideActions: [redirectAfter(introMessage.id)],
    });

    expect(getVisibleMessages()).toEqual(["Intro", redirectUrl, "Intro [Yes]"]);
  });
});

describe("bubble that WhatsApp can't display", () => {
  it("sends the redirect link anchored on an empty text before the buttons", async () => {
    await sendReply({
      messages: [
        {
          id: "empty",
          type: BubbleBlockType.TEXT,
          content: { type: "richText", richText: [] },
        },
      ],
      input: buttonsInput,
      clientSideActions: [redirectAfter("empty")],
    });

    expect(getVisibleMessages()).toEqual([redirectUrl, "― [Yes]"]);
  });

  it("sends the redirect link anchored on a GIF", async () => {
    await sendReply({
      messages: [gifMessage],
      clientSideActions: [redirectAfter(gifMessage.id)],
    });

    expect(getVisibleMessages()).toEqual([redirectUrl]);
  });

  it("waits for the webhook anchored on a GIF", async () => {
    const result = await sendReply({
      messages: [gifMessage],
      clientSideActions: [listenForWebhookAfter(gifMessage.id)],
    });

    expect(result).toEqual({ type: "shouldWaitForWebhook" });
  });
});

const introMessage = {
  id: "intro",
  type: BubbleBlockType.TEXT,
  content: {
    type: "richText",
    richText: [{ type: "p", children: [{ text: "Intro" }] }],
  },
} satisfies ContinueChatResponse["messages"][number];

const welcomeMessage = {
  id: "welcome",
  type: BubbleBlockType.TEXT,
  content: {
    type: "richText",
    richText: [{ type: "p", children: [{ text: "Welcome" }] }],
  },
} satisfies ContinueChatResponse["messages"][number];

const gifMessage = {
  id: "gif",
  type: BubbleBlockType.IMAGE,
  content: { url: "https://example.com/hello.gif" },
} satisfies ContinueChatResponse["messages"][number];

const buttonsInput = {
  id: "buttons",
  type: InputBlockType.CHOICE,
  items: [{ id: "yes", content: "Yes" }],
} satisfies ContinueChatResponse["input"];

const redirectAfter = (lastBubbleBlockId: string): ClientSideAction => ({
  type: "redirect",
  redirect: { url: redirectUrl },
  lastBubbleBlockId,
});

const listenForWebhookAfter = (
  lastBubbleBlockId: string,
): ClientSideAction => ({
  type: "listenForWebhook",
  room: "room",
  token: "token",
  expectsDedicatedReply: true,
  lastBubbleBlockId,
});

const state = sessionStateSchema.parse({
  version: "3",
  workspaceId: "workspace",
  typebotsQueue: [
    {
      answers: [],
      typebot: {
        version: "6.1",
        id: "typebot",
        groups: [],
        events: [
          {
            id: "start",
            type: "start",
            graphCoordinates: { x: 0, y: 0 },
            outgoingEdgeId: "edge",
          },
        ],
        edges: [],
        variables: [],
      },
    },
  ],
  typingEmulation: { enabled: false, delayBetweenBubbles: 0 },
});

const sendReply = async (
  reply: Pick<ContinueChatResponse, "messages" | "input" | "clientSideActions">,
) => {
  const result = sendChatReplyToWhatsApp({
    to: "33612345678",
    isFirstChatChunk: true,
    credentials: {
      provider: "meta",
      systemUserAccessToken: "token",
      phoneNumberId: "phone",
    },
    state,
    ...reply,
  });
  await vi.runAllTimersAsync();
  return result;
};

const getVisibleMessages = () =>
  sentMessages.map(({ message }) => {
    if (message.type === "text") return message.text.body;
    if (message.type !== "interactive") return message.type;
    const buttonTitles = message.interactive.action.buttons.map(
      ({ reply }) => reply.title,
    );
    return `${message.interactive.body?.text} [${buttonTitles.join(", ")}]`;
  });
