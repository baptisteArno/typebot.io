import { beforeEach, describe, expect, it, vi } from "vitest";
import { resumeWhatsAppFlow } from "./resumeWhatsAppFlow";
import { WhatsAppError } from "./WhatsAppError";

const mocks = vi.hoisted(() => ({
  getSession: vi.fn(),
  continueBotFlow: vi.fn(),
  startWhatsAppSession: vi.fn(),
  findPublicTypebotToStart: vi.fn(),
  sendChatReplyToWhatsApp: vi.fn(),
  sendWhatsAppTypingIndicator: vi.fn(),
}));

vi.mock("@typebot.io/env", () => ({ env: {} }));
vi.mock("@typebot.io/lib/redis", () => ({ default: undefined }));
vi.mock("@typebot.io/chat-session/queries/getSession", () => ({
  getSession: mocks.getSession,
}));
vi.mock("@typebot.io/chat-session/queries/upsertSession", () => ({
  upsertSession: vi.fn(),
}));
vi.mock("@typebot.io/runtime-session-store", () => ({
  withSessionStore: async (
    _sessionId: string,
    run: (sessionStore: object) => Promise<void>,
  ) => run({}),
}));
vi.mock("@typebot.io/bot-engine/continueBotFlow", () => ({
  continueBotFlow: mocks.continueBotFlow,
}));
vi.mock("@typebot.io/bot-engine/saveStateToDatabase", () => ({
  saveStateToDatabase: vi.fn(),
}));
vi.mock("@typebot.io/groups/helpers/getBlockById", () => ({
  getBlockById: () => ({ block: undefined }),
}));
vi.mock("./convertWhatsAppMessageToTypebotMessage", () => ({
  convertWhatsAppMessageToTypebotMessage: async () => ({
    type: "text",
    text: "hello",
  }),
}));
vi.mock("./findPublicTypebotToStart", () => ({
  findPublicTypebotToStart: mocks.findPublicTypebotToStart,
}));
vi.mock("./startWhatsAppSession", () => ({
  startWhatsAppSession: mocks.startWhatsAppSession,
}));
vi.mock("./sendChatReplyToWhatsApp", () => ({
  sendChatReplyToWhatsApp: mocks.sendChatReplyToWhatsApp,
}));
vi.mock("./sendWhatsAppTypingIndicator", () => ({
  sendWhatsAppTypingIndicator: mocks.sendWhatsAppTypingIndicator,
}));

const sessionState = {
  currentBlockId: "block-id",
  typebotsQueue: [
    { resultId: "result-id", typebot: { id: "typebot-id", groups: [] } },
  ],
};

const flowResponse = {
  messages: [],
  input: undefined,
  logs: [],
  clientSideActions: [],
  visitedEdges: [],
  setVariableHistory: [],
  newSessionState: sessionState,
};

const credentialsData = {
  provider: "meta" as const,
  systemUserAccessToken: "system-user-token",
  phoneNumberId: "phone-number-id",
};

const contact = { name: "Jane", phoneNumber: "33612345678" };

const textMessage = (id: string) => ({
  from: "33612345678",
  id,
  timestamp: String(Math.floor(Date.now() / 1000)),
  type: "text" as const,
  text: { body: "hello" },
});

const productionProps = {
  sessionId: "wa-phone-number-id-33612345678",
  phoneNumberId: "phone-number-id",
  workspaceId: "workspace-id",
  credentialsId: "credentials-id",
  credentialsData,
  contact,
};

describe("resumeWhatsAppFlow", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getSession.mockResolvedValue({
      updatedAt: new Date(),
      isReplying: false,
      state: sessionState,
    });
    mocks.continueBotFlow.mockResolvedValue(flowResponse);
    mocks.startWhatsAppSession.mockResolvedValue(flowResponse);
    mocks.sendChatReplyToWhatsApp.mockResolvedValue(undefined);
    mocks.sendWhatsAppTypingIndicator.mockResolvedValue(undefined);
  });

  it("sends the typing indicator once even when the flow resumes twice", async () => {
    mocks.sendChatReplyToWhatsApp
      .mockResolvedValueOnce({ type: "replyToSend", replyToSend: undefined })
      .mockResolvedValueOnce(undefined);

    await resumeWhatsAppFlow({
      ...productionProps,
      receivedMessages: [textMessage("wamid.first")],
    });

    expect(mocks.continueBotFlow).toHaveBeenCalledTimes(2);
    expect(mocks.sendWhatsAppTypingIndicator).toHaveBeenCalledTimes(1);
    expect(mocks.sendWhatsAppTypingIndicator).toHaveBeenCalledWith({
      messageId: "wamid.first",
      credentials: credentialsData,
    });
  });

  it("skips the typing indicator when no bot would answer", async () => {
    mocks.getSession.mockResolvedValue(null);
    mocks.findPublicTypebotToStart.mockRejectedValue(
      new WhatsAppError("No public typebot with WhatsApp integration found"),
    );

    await expect(
      resumeWhatsAppFlow({
        ...productionProps,
        receivedMessages: [textMessage("wamid.first")],
      }),
    ).rejects.toThrowError(WhatsAppError);

    expect(mocks.sendWhatsAppTypingIndicator).not.toHaveBeenCalled();
    expect(mocks.startWhatsAppSession).not.toHaveBeenCalled();
  });

  it("starts the bot it found and shows it typing", async () => {
    const publicTypebot = {
      settings: { whatsApp: { isEnabled: true } },
      typebot: { id: "typebot-id", publicId: "public-id" },
    };
    mocks.getSession.mockResolvedValue(null);
    mocks.findPublicTypebotToStart.mockResolvedValue(publicTypebot);

    await resumeWhatsAppFlow({
      ...productionProps,
      receivedMessages: [textMessage("wamid.first")],
    });

    expect(mocks.findPublicTypebotToStart).toHaveBeenCalledWith({
      workspaceId: "workspace-id",
      credentialsId: "credentials-id",
      incomingMessage: { type: "text", text: "hello" },
    });
    expect(mocks.startWhatsAppSession).toHaveBeenCalledWith(
      expect.objectContaining({ publicTypebot, contact }),
    );
    expect(mocks.sendWhatsAppTypingIndicator).toHaveBeenCalledTimes(1);
  });

  it("continues an expired session it restarted instead of restarting it again", async () => {
    mocks.getSession.mockResolvedValue({
      updatedAt: new Date(Date.now() - 2 * 60 * 60 * 1000),
      isReplying: false,
      state: { ...sessionState, expiryTimeout: 60 * 60 * 1000 },
    });
    mocks.findPublicTypebotToStart.mockResolvedValue({
      settings: { whatsApp: { isEnabled: true } },
      typebot: { id: "typebot-id", publicId: "public-id" },
    });
    mocks.sendChatReplyToWhatsApp
      .mockResolvedValueOnce({ type: "replyToSend", replyToSend: undefined })
      .mockResolvedValueOnce(undefined);

    await resumeWhatsAppFlow({
      ...productionProps,
      receivedMessages: [textMessage("wamid.first")],
    });

    expect(mocks.startWhatsAppSession).toHaveBeenCalledTimes(1);
    expect(mocks.continueBotFlow).toHaveBeenCalledTimes(1);
    expect(mocks.sendWhatsAppTypingIndicator).toHaveBeenCalledTimes(1);
  });

  it("marks the latest of several grouped messages", async () => {
    await resumeWhatsAppFlow({
      ...productionProps,
      receivedMessages: [
        textMessage("wamid.first"),
        textMessage("wamid.second"),
      ],
    });

    expect(mocks.sendWhatsAppTypingIndicator).toHaveBeenCalledWith({
      messageId: "wamid.second",
      credentials: credentialsData,
    });
  });

  it("sends no typing indicator for a webhook block response", async () => {
    await resumeWhatsAppFlow({
      ...productionProps,
      receivedMessages: [
        {
          from: "33612345678",
          timestamp: new Date().toISOString(),
          type: "webhook",
          webhook: { data: "{}" },
        },
      ],
      callFrom: "webhook",
    });

    expect(mocks.continueBotFlow).toHaveBeenCalledTimes(1);
    expect(mocks.sendWhatsAppTypingIndicator).not.toHaveBeenCalled();
  });

  it("sends the reply only after Meta acknowledged the typing indicator", async () => {
    const { promise: typingIndicatorSending, resolve: acknowledge } =
      Promise.withResolvers<void>();
    mocks.sendWhatsAppTypingIndicator.mockReturnValue(typingIndicatorSending);

    const resuming = resumeWhatsAppFlow({
      ...productionProps,
      receivedMessages: [textMessage("wamid.first")],
    });
    await vi.waitFor(() => expect(mocks.continueBotFlow).toHaveBeenCalled());
    expect(mocks.sendChatReplyToWhatsApp).not.toHaveBeenCalled();

    acknowledge();
    await resuming;

    expect(mocks.sendChatReplyToWhatsApp).toHaveBeenCalledTimes(1);
  });

  it("waits for the typing indicator even when the flow fails", async () => {
    const { promise: typingIndicatorSending, resolve: acknowledge } =
      Promise.withResolvers<void>();
    mocks.sendWhatsAppTypingIndicator.mockReturnValue(typingIndicatorSending);
    mocks.continueBotFlow.mockRejectedValue(new Error("Engine failure"));

    let hasSettled = false;
    const resuming = resumeWhatsAppFlow({
      ...productionProps,
      receivedMessages: [textMessage("wamid.first")],
    }).finally(() => {
      hasSettled = true;
    });
    await vi.waitFor(() => expect(mocks.continueBotFlow).toHaveBeenCalled());
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(hasSettled).toBe(false);

    acknowledge();
    await expect(resuming).rejects.toThrowError("Engine failure");
  });
});
