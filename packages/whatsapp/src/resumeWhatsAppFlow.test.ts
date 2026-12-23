import { beforeEach, describe, expect, it, vi } from "vitest";
import { resumeWhatsAppFlow } from "./resumeWhatsAppFlow";
import { WhatsAppError } from "./WhatsAppError";

type StoredSession = {
  createdAt: Date;
  state: unknown;
  updatedAt: Date;
  isReplying: boolean | null;
};

const mocks = vi.hoisted(() => {
  const sessions = new Map<string, StoredSession>();
  const redisLists = new Map<string, string[]>();
  return {
    sessions,
    redisLists,
    getSessionWithStoredCreatedAt: async (id: string) => {
      const session = sessions.get(id) ?? null;
      return { session, storedCreatedAt: session?.createdAt };
    },
    claimSessionStart: async ({
      id,
      storedCreatedAt,
    }: {
      id: string;
      storedCreatedAt: Date | undefined;
    }) => {
      if (sessions.get(id)?.createdAt !== storedCreatedAt) return;
      const createdAt = new Date();
      sessions.set(id, {
        createdAt,
        updatedAt: createdAt,
        state: null,
        isReplying: true,
      });
      return createdAt;
    },
    claimSessionTurn: async ({
      id,
      storedCreatedAt,
    }: {
      id: string;
      storedCreatedAt: Date;
    }) => {
      const session = sessions.get(id);
      if (!session || session.createdAt !== storedCreatedAt) return;
      const createdAt = new Date();
      sessions.set(id, { ...session, createdAt, isReplying: true });
      return createdAt;
    },
    releaseSessionStart: async ({ id }: { id: string }) => {
      sessions.delete(id);
    },
    redis: {
      rpush: async (key: string, ...values: string[]) => {
        redisLists.set(key, [...(redisLists.get(key) ?? []), ...values]);
      },
      expire: async () => {},
      lrange: async (key: string) => redisLists.get(key) ?? [],
      del: async (...keys: string[]) => {
        for (const key of keys) redisLists.delete(key);
      },
    },
    continueBotFlow: vi.fn(),
    startWhatsAppSession: vi.fn(),
    findPublicTypebotToStart: vi.fn(),
    sendChatReplyToWhatsApp: vi.fn(),
    sendWhatsAppTypingIndicator: vi.fn(),
  };
});

vi.mock("@typebot.io/env", () => ({ env: {} }));
vi.mock("@typebot.io/lib/redis", () => ({ default: mocks.redis }));
vi.mock("@typebot.io/chat-session/queries/getSession", () => ({
  getSessionWithStoredCreatedAt: mocks.getSessionWithStoredCreatedAt,
}));
vi.mock("@typebot.io/chat-session/queries/markSessionAsReplying", () => ({
  markSessionAsReplying: async () => ({ isSessionReplaced: false }),
}));
vi.mock("@typebot.io/chat-session/queries/claimSessionStart", () => ({
  claimSessionStart: mocks.claimSessionStart,
}));
vi.mock("@typebot.io/chat-session/queries/claimSessionTurn", () => ({
  claimSessionTurn: mocks.claimSessionTurn,
}));
vi.mock("@typebot.io/chat-session/queries/releaseSessionTurn", () => ({
  releaseSessionTurn: async () => ({ count: 1 }),
}));
vi.mock("@typebot.io/chat-session/queries/releaseSessionStart", () => ({
  releaseSessionStart: mocks.releaseSessionStart,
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

const contact = { name: "Jane", phoneNumber: "33612345678" };

const webSessionState = {
  workspaceId: "workspace-id",
  currentBlockId: "block-id",
  typebotsQueue: [
    { resultId: "result-id", typebot: { id: "typebot-id", groups: [] } },
  ],
};

const sessionState = {
  ...webSessionState,
  whatsApp: { contact },
  expiryTimeout: 60 * 60 * 1000,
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

const expiredSession = () => ({
  createdAt: new Date(1000),
  updatedAt: new Date(Date.now() - 2 * 60 * 60 * 1000),
  isReplying: false,
  state: sessionState,
});

const credentialsData = {
  provider: "meta" as const,
  systemUserAccessToken: "system-user-token",
  phoneNumberId: "phone-number-id",
};

const textMessage = (id: string) => ({
  from: "33612345678",
  id,
  timestamp: String(Math.floor(Date.now() / 1000)),
  type: "text" as const,
  text: { body: "hello" },
});

const imageMessage = (id: string) => ({
  from: "33612345678",
  id,
  timestamp: String(Math.floor(Date.now() / 1000)),
  type: "image" as const,
  image: { id: "media-id", mime_type: "image/jpeg" },
});

const publicTypebot = {
  settings: { whatsApp: { isEnabled: true } },
  typebot: { id: "typebot-id", publicId: "public-id" },
};

const productionProps = {
  sessionId: "whatsapp-credentials-id-phone-number-id-33612345678",
  workspaceId: "workspace-id",
  credentialsId: "credentials-id",
  credentialsData,
  contact,
};

const previewProps = {
  ...productionProps,
  sessionId: "wa-preview-33612345678",
  workspaceId: undefined,
  credentialsId: undefined,
};

describe("resumeWhatsAppFlow", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.sessions.clear();
    mocks.redisLists.clear();
    mocks.sessions.set(productionProps.sessionId, {
      createdAt: new Date(1000),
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
    mocks.sessions.clear();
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
    mocks.sessions.clear();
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
    mocks.sessions.set(productionProps.sessionId, expiredSession());
    mocks.findPublicTypebotToStart.mockResolvedValue(publicTypebot);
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

  it("refuses a webhook block response meant for a session replaced since", async () => {
    mocks.sessions.set(productionProps.sessionId, {
      createdAt: new Date(2000),
      updatedAt: new Date(),
      isReplying: false,
      state: sessionState,
    });

    await expect(
      resumeWhatsAppFlow({
        ...productionProps,
        receivedMessages: [textMessage("wamid.first")],
        callFrom: "webhook",
        expectedSessionCreatedAt: new Date(1000),
      }),
    ).rejects.toThrowError("Session was replaced");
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

  describe("when no bot answers a message", () => {
    it.each([
      "No public typebot with WhatsApp integration found",
      "Message did not matched any condition",
      "Typebot to start is unavailable",
    ])("starts the bot available on the contact's next message (%s)", async (noBotErrorMessage) => {
      mocks.sessions.clear();
      mocks.findPublicTypebotToStart
        .mockRejectedValueOnce(new WhatsAppError(noBotErrorMessage))
        .mockResolvedValueOnce(publicTypebot);

      await expect(
        resumeWhatsAppFlow({
          ...productionProps,
          receivedMessages: [textMessage("wamid.first")],
        }),
      ).rejects.toThrowError(noBotErrorMessage);
      expect(mocks.sessions.has(productionProps.sessionId)).toBe(false);

      await resumeWhatsAppFlow({
        ...productionProps,
        receivedMessages: [textMessage("wamid.second")],
      });

      expect(mocks.startWhatsAppSession).toHaveBeenCalledWith(
        expect.objectContaining({ publicTypebot, contact }),
      );
    });

    it("restarts an expired session on the contact's next message", async () => {
      mocks.sessions.set(productionProps.sessionId, expiredSession());
      mocks.findPublicTypebotToStart
        .mockRejectedValueOnce(
          new WhatsAppError(
            "No public typebot with WhatsApp integration found",
          ),
        )
        .mockResolvedValueOnce(publicTypebot);

      await expect(
        resumeWhatsAppFlow({
          ...productionProps,
          receivedMessages: [textMessage("wamid.first")],
        }),
      ).rejects.toThrowError(WhatsAppError);

      await resumeWhatsAppFlow({
        ...productionProps,
        receivedMessages: [textMessage("wamid.second")],
      });

      expect(mocks.startWhatsAppSession).toHaveBeenCalledWith(
        expect.objectContaining({ publicTypebot, contact }),
      );
      expect(mocks.continueBotFlow).not.toHaveBeenCalled();
    });

    it("starts the bot on the next message after an unanswered media message", async () => {
      vi.useFakeTimers({ toFake: ["setTimeout"] });
      try {
        mocks.sessions.clear();
        mocks.findPublicTypebotToStart
          .mockRejectedValueOnce(
            new WhatsAppError(
              "No public typebot with WhatsApp integration found",
            ),
          )
          .mockResolvedValueOnce(publicTypebot);

        const unansweredImage = expect(
          resumeWhatsAppFlow({
            ...productionProps,
            receivedMessages: [imageMessage("wamid.first")],
          }),
        ).rejects.toThrowError(WhatsAppError);
        await vi.advanceTimersByTimeAsync(3_000);
        await unansweredImage;

        await resumeWhatsAppFlow({
          ...productionProps,
          receivedMessages: [textMessage("wamid.second")],
        });

        expect(mocks.startWhatsAppSession).toHaveBeenCalledWith(
          expect.objectContaining({ publicTypebot, contact }),
        );
      } finally {
        vi.useRealTimers();
      }
    });
  });

  it("restarts an expired session on the message that follows a webhook response", async () => {
    mocks.sessions.set(productionProps.sessionId, expiredSession());
    mocks.findPublicTypebotToStart.mockResolvedValue(publicTypebot);

    await expect(
      resumeWhatsAppFlow({
        ...productionProps,
        contact: undefined,
        receivedMessages: [
          {
            from: "33612345678",
            timestamp: new Date().toISOString(),
            type: "webhook",
            webhook: { data: "{}" },
          },
        ],
        callFrom: "webhook",
      }),
    ).rejects.toThrowError(WhatsAppError);

    await resumeWhatsAppFlow({
      ...productionProps,
      receivedMessages: [textMessage("wamid.first")],
    });
    expect(mocks.startWhatsAppSession).toHaveBeenCalledTimes(1);
  });

  describe("when a bot starts for a new contact", () => {
    it("ignores a parallel first message while the bot is starting", async () => {
      mocks.sessions.clear();
      mocks.findPublicTypebotToStart.mockResolvedValue(publicTypebot);
      const { promise: startedFlow, resolve: finishStart } =
        Promise.withResolvers<typeof flowResponse>();
      mocks.startWhatsAppSession.mockReturnValue(startedFlow);

      const firstMessage = resumeWhatsAppFlow({
        ...productionProps,
        receivedMessages: [textMessage("wamid.first")],
      });
      await vi.waitFor(() =>
        expect(mocks.startWhatsAppSession).toHaveBeenCalled(),
      );

      await expect(
        resumeWhatsAppFlow({
          ...productionProps,
          receivedMessages: [textMessage("wamid.second")],
        }),
      ).rejects.toThrowError("Session is empty");

      finishStart(flowResponse);
      await firstMessage;
      expect(mocks.startWhatsAppSession).toHaveBeenCalledTimes(1);
    });
  });

  it("continues a preview session", async () => {
    mocks.sessions.set(previewProps.sessionId, {
      createdAt: new Date(1000),
      updatedAt: new Date(),
      isReplying: false,
      state: { ...webSessionState, previewUserId: "user-id" },
    });

    await resumeWhatsAppFlow({
      ...previewProps,
      receivedMessages: [textMessage("wamid.first")],
    });

    expect(mocks.continueBotFlow).toHaveBeenCalledTimes(1);
  });

  describe("when the stored session was not started from WhatsApp", () => {
    it.each([
      { case: "idle", isReplying: false, state: webSessionState },
      { case: "replying", isReplying: true, state: webSessionState },
      {
        case: "already resumed once",
        isReplying: false,
        state: { ...webSessionState, whatsApp: { contact } },
      },
    ])("starts the contact's bot instead of continuing it ($case)", async ({
      isReplying,
      state,
    }) => {
      mocks.sessions.set(productionProps.sessionId, {
        createdAt: new Date(1000),
        updatedAt: new Date(),
        isReplying,
        state,
      });
      mocks.findPublicTypebotToStart.mockResolvedValue(publicTypebot);

      await resumeWhatsAppFlow({
        ...productionProps,
        receivedMessages: [textMessage("wamid.first")],
      });

      expect(mocks.startWhatsAppSession).toHaveBeenCalledWith(
        expect.objectContaining({ publicTypebot, contact }),
      );
      expect(mocks.continueBotFlow).not.toHaveBeenCalled();
    });

    it("starts the contact's bot once when a second message arrives meanwhile", async () => {
      mocks.sessions.set(productionProps.sessionId, {
        createdAt: new Date(1000),
        updatedAt: new Date(),
        isReplying: false,
        state: webSessionState,
      });
      mocks.findPublicTypebotToStart.mockResolvedValue(publicTypebot);
      const { promise: startedFlow, resolve: finishStart } =
        Promise.withResolvers<typeof flowResponse>();
      mocks.startWhatsAppSession.mockReturnValue(startedFlow);

      const firstMessage = resumeWhatsAppFlow({
        ...productionProps,
        receivedMessages: [textMessage("wamid.first")],
      });
      await vi.waitFor(() =>
        expect(mocks.startWhatsAppSession).toHaveBeenCalled(),
      );
      await expect(
        resumeWhatsAppFlow({
          ...productionProps,
          receivedMessages: [textMessage("wamid.second")],
        }),
      ).rejects.toThrowError("Session is empty");

      finishStart(flowResponse);
      await firstMessage;
      expect(mocks.startWhatsAppSession).toHaveBeenCalledTimes(1);
    });

    it("starts the contact's bot on the message that follows a webhook response", async () => {
      mocks.sessions.set(productionProps.sessionId, {
        createdAt: new Date(1000),
        updatedAt: new Date(),
        isReplying: true,
        state: { ...webSessionState, whatsApp: { contact } },
      });
      mocks.findPublicTypebotToStart.mockResolvedValue(publicTypebot);

      await expect(
        resumeWhatsAppFlow({
          ...productionProps,
          contact: undefined,
          receivedMessages: [
            {
              from: "33612345678",
              timestamp: new Date().toISOString(),
              type: "webhook",
              webhook: { data: "{}" },
            },
          ],
          callFrom: "webhook",
        }),
      ).rejects.toThrowError(WhatsAppError);
      expect(mocks.continueBotFlow).not.toHaveBeenCalled();

      await resumeWhatsAppFlow({
        ...productionProps,
        receivedMessages: [textMessage("wamid.first")],
      });
      expect(mocks.startWhatsAppSession).toHaveBeenCalledWith(
        expect.objectContaining({ publicTypebot, contact }),
      );
    });

    it("does not continue it from the preview number", async () => {
      mocks.sessions.set(previewProps.sessionId, {
        createdAt: new Date(1000),
        updatedAt: new Date(),
        isReplying: false,
        state: webSessionState,
      });
      mocks.findPublicTypebotToStart.mockRejectedValue(
        new WhatsAppError(
          "Can't start WhatsApp session without workspaceId or credentialsId",
        ),
      );

      await expect(
        resumeWhatsAppFlow({
          ...previewProps,
          receivedMessages: [textMessage("wamid.first")],
        }),
      ).rejects.toThrowError(WhatsAppError);

      expect(mocks.continueBotFlow).not.toHaveBeenCalled();
    });
  });
});
