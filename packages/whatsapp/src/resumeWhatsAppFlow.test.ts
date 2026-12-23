import { beforeEach, describe, expect, it, vi } from "vitest";
import { resumeWhatsAppFlow } from "./resumeWhatsAppFlow";
import { WhatsAppError } from "./WhatsAppError";

type StoredSession = {
  createdAt: Date;
  updatedAt: Date;
  state: unknown;
  isReplying: boolean;
};

const mocks = vi.hoisted(() => {
  const sessions = new Map<string, StoredSession>();
  const redisLists = new Map<string, string[]>();
  // Unique even for two sessions stored within the same millisecond.
  let lastCreatedAt = Date.now();
  const store = (id: string, session: Partial<StoredSession>) => {
    lastCreatedAt += 1;
    const createdAt = new Date(lastCreatedAt);
    sessions.set(id, {
      updatedAt: new Date(),
      state: null,
      isReplying: false,
      ...session,
      createdAt,
    });
    return createdAt;
  };
  return {
    sessions,
    redisLists,
    store,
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
    sendChatReplyToWhatsApp: vi.fn(),
  };
});

vi.mock("@typebot.io/env", () => ({
  env: {
    META_SYSTEM_USER_TOKEN: "token",
    WHATSAPP_PREVIEW_FROM_PHONE_NUMBER_ID: "phone-number-id",
  },
}));
vi.mock("@typebot.io/lib/redis", () => ({ default: mocks.redis }));
vi.mock("@typebot.io/lib/s3/uploadFileToBucket", () => ({
  uploadFileToBucket: vi.fn(),
}));
vi.mock("@typebot.io/chat-session/queries/getSession", () => ({
  getSessionWithStoredCreatedAt: async (id: string) => {
    const session = mocks.sessions.get(id) ?? null;
    return { session, storedCreatedAt: session?.createdAt };
  },
}));
vi.mock("@typebot.io/chat-session/queries/claimSessionStart", () => ({
  claimSessionStart: async ({
    id,
    storedCreatedAt,
  }: {
    id: string;
    storedCreatedAt: Date | undefined;
  }) => {
    if (mocks.sessions.get(id)?.createdAt !== storedCreatedAt) return;
    return mocks.store(id, { isReplying: true });
  },
}));
vi.mock("@typebot.io/chat-session/queries/claimSessionTurn", () => ({
  claimSessionTurn: async ({
    id,
    storedCreatedAt,
  }: {
    id: string;
    storedCreatedAt: Date;
  }) => {
    const session = mocks.sessions.get(id);
    if (session?.createdAt !== storedCreatedAt) return;
    return mocks.store(id, { ...session, isReplying: true });
  },
}));
vi.mock("@typebot.io/chat-session/queries/releaseSessionStart", () => ({
  releaseSessionStart: async ({ id }: { id: string }) => {
    mocks.sessions.delete(id);
  },
}));
vi.mock("@typebot.io/chat-session/queries/releaseSessionTurn", () => ({
  releaseSessionTurn: async ({ id }: { id: string }) => {
    const session = mocks.sessions.get(id);
    if (session) session.isReplying = false;
  },
}));
vi.mock("@typebot.io/runtime-session-store", () => ({
  getSessionStore: () => ({}),
  deleteSessionStore: () => {},
}));
vi.mock("@typebot.io/bot-engine/continueBotFlow", () => ({
  continueBotFlow: mocks.continueBotFlow,
}));
vi.mock("@typebot.io/bot-engine/saveStateToDatabase", () => ({
  saveStateToDatabase: async ({
    sessionId: { id },
    session: { state },
  }: {
    sessionId: { id: string };
    session: { state: unknown };
  }) => {
    const session = mocks.sessions.get(id);
    if (!session) return;
    session.state = state;
    session.isReplying = false;
  },
}));
vi.mock("@typebot.io/credentials/getCredentials", () => ({
  getCredentials: async () => ({ data: "", iv: "" }),
}));
vi.mock("@typebot.io/credentials/decrypt", () => ({
  decrypt: async () => ({
    provider: "meta",
    systemUserAccessToken: "token",
    phoneNumberId: "phone-number-id",
  }),
}));
vi.mock("./downloadMedia", () => ({ downloadMedia: vi.fn() }));
vi.mock("./startWhatsAppSession", () => ({
  startWhatsAppSession: mocks.startWhatsAppSession,
}));
vi.mock("./sendChatReplyToWhatsApp", () => ({
  sendChatReplyToWhatsApp: mocks.sendChatReplyToWhatsApp,
}));

const contact = { name: "Jane", phoneNumber: "33612345678" };

const webSessionState = {
  workspaceId: "workspace-id",
  typebotsQueue: [
    { resultId: "result-id", typebot: { id: "typebot-id", groups: [] } },
  ],
};

const flowResponse = {
  messages: [],
  logs: [],
  clientSideActions: [],
  visitedEdges: [],
  setVariableHistory: [],
  newSessionState: webSessionState,
};

const sessionId = "whatsapp-credentials-id-phone-number-id-33612345678";

const receiveMessage = (
  props?: Partial<Parameters<typeof resumeWhatsAppFlow>[0]>,
) =>
  resumeWhatsAppFlow({
    sessionId,
    workspaceId: "workspace-id",
    credentialsId: "credentials-id",
    contact,
    receivedMessages: [
      {
        from: "33612345678",
        timestamp: String(Math.floor(Date.now() / 1000)),
        type: "text",
        text: { body: "hello" },
      },
    ],
    ...props,
  });

const image = (mediaId: string) => ({
  receivedMessages: [
    {
      from: "33612345678",
      timestamp: String(Math.floor(Date.now() / 1000)),
      type: "image" as const,
      image: { id: mediaId, mime_type: "image/jpeg" },
    },
  ],
});

const waitingState = {
  ...webSessionState,
  whatsApp: { contact },
  expiryTimeout: 60_000,
};

const storeSession = (
  state: object | null,
  { isReplying = false, updatedAt = new Date() } = {},
) => mocks.store(sessionId, { state, isReplying, updatedAt });

const longAgo = new Date(Date.now() - 60 * 60 * 1000);

describe("resumeWhatsAppFlow", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.sessions.clear();
    mocks.redisLists.clear();
    mocks.continueBotFlow.mockResolvedValue(flowResponse);
    mocks.startWhatsAppSession.mockResolvedValue({
      ...flowResponse,
      newSessionState: waitingState,
    });
  });

  it("continues a session started from WhatsApp", async () => {
    storeSession(waitingState);

    await receiveMessage();

    expect(mocks.continueBotFlow).toHaveBeenCalledTimes(1);
    expect(mocks.startWhatsAppSession).not.toHaveBeenCalled();
  });

  it("continues a preview", async () => {
    storeSession(webSessionState);

    await receiveMessage({ workspaceId: undefined, credentialsId: undefined });

    expect(mocks.continueBotFlow).toHaveBeenCalledTimes(1);
  });

  it.each([
    { case: "idle", state: webSessionState, isReplying: false },
    { case: "replying", state: webSessionState, isReplying: true },
    {
      case: "already resumed once",
      state: { ...webSessionState, whatsApp: { contact } },
      isReplying: false,
    },
  ])(
    "starts the contact's bot instead of continuing a web session ($case)",
    async ({ state, isReplying }) => {
      storeSession(state, { isReplying });

      await receiveMessage();

      expect(mocks.startWhatsAppSession).toHaveBeenCalledTimes(1);
      expect(mocks.continueBotFlow).not.toHaveBeenCalled();
    },
  );

  it("starts the contact's bot instead of continuing a session of another workspace", async () => {
    storeSession({
      ...webSessionState,
      workspaceId: "other-workspace-id",
      expiryTimeout: 60_000,
    });

    await receiveMessage();

    expect(mocks.startWhatsAppSession).toHaveBeenCalledTimes(1);
    expect(mocks.continueBotFlow).not.toHaveBeenCalled();
  });

  it("refuses a webhook response to a session of another workspace", async () => {
    storeSession({
      ...webSessionState,
      workspaceId: "other-workspace-id",
      expiryTimeout: 60_000,
    });
    const storedSession = { ...mocks.sessions.get(sessionId) };

    await expect(
      receiveMessage({ contact: undefined, callFrom: "webhook" }),
    ).rejects.toThrowError(WhatsAppError);

    expect(mocks.continueBotFlow).not.toHaveBeenCalled();
    expect(mocks.sessions.get(sessionId)).toEqual(storedSession);
  });

  it("refuses a webhook response to a web session without changing it", async () => {
    storeSession({ ...webSessionState, whatsApp: { contact } });
    const storedSession = { ...mocks.sessions.get(sessionId) };

    await expect(
      receiveMessage({ contact: undefined, callFrom: "webhook" }),
    ).rejects.toThrowError(WhatsAppError);

    expect(mocks.continueBotFlow).not.toHaveBeenCalled();
    expect(mocks.sessions.get(sessionId)).toEqual(storedSession);
  });

  it.each([
    { stored: "no session" },
    { stored: "an expired session", state: waitingState },
    { stored: "a start abandoned long ago", state: null },
  ])(
    "starts the bot once for simultaneous first messages with $stored",
    async ({ state }) => {
      if (state !== undefined)
        storeSession(state, { isReplying: true, updatedAt: longAgo });

      await Promise.allSettled([receiveMessage(), receiveMessage()]);

      expect(mocks.startWhatsAppSession).toHaveBeenCalledTimes(1);
      await receiveMessage();
      expect(mocks.continueBotFlow).toHaveBeenCalledTimes(1);
    },
  );

  it("continues an expired session it restarted instead of restarting it again", async () => {
    storeSession(waitingState, { updatedAt: longAgo });
    mocks.sendChatReplyToWhatsApp.mockResolvedValueOnce({
      type: "replyToSend",
      replyToSend: undefined,
    });

    await receiveMessage();

    expect(mocks.startWhatsAppSession).toHaveBeenCalledTimes(1);
    expect(mocks.continueBotFlow).toHaveBeenCalledTimes(1);
  });

  it("starts the bot on the message that follows one no bot answered", async () => {
    mocks.startWhatsAppSession.mockRejectedValueOnce(
      new WhatsAppError("Message did not matched any condition"),
    );
    await expect(receiveMessage()).rejects.toThrowError(WhatsAppError);

    await receiveMessage();
    expect(mocks.startWhatsAppSession).toHaveBeenCalledTimes(2);
  });

  it("answers once when two texts arrive at the same time", async () => {
    storeSession(waitingState);
    await Promise.allSettled([receiveMessage(), receiveMessage()]);
    expect(mocks.continueBotFlow).toHaveBeenCalledTimes(1);
  });

  it("answers the message that follows a reply that failed", async () => {
    storeSession(waitingState);
    mocks.continueBotFlow.mockRejectedValueOnce(new Error("Engine failure"));
    await expect(receiveMessage()).rejects.toThrowError("Engine failure");

    await receiveMessage();
    expect(mocks.continueBotFlow).toHaveBeenCalledTimes(2);
  });

  it.each([
    {
      input: "text",
      block: { type: "text input", options: { attachments: {} } },
      files: {
        attachedFileUrls: [
          expect.stringContaining("first"),
          expect.stringContaining("second"),
        ],
      },
    },
    {
      input: "file",
      block: { type: "file input", options: { isMultipleAllowed: true } },
      files: { text: expect.stringMatching(/first\.jpeg, \S+second\.jpeg$/) },
    },
  ])(
    "answers a $input input once with images sent shortly after one another",
    async ({ block, files }) => {
      const [queue] = webSessionState.typebotsQueue;
      storeSession({
        ...waitingState,
        currentBlockId: "input",
        typebotsQueue: [
          {
            ...queue,
            typebot: {
              ...queue.typebot,
              groups: [{ id: "group", blocks: [{ id: "input", ...block }] }],
            },
          },
        ],
      });

      const first = receiveMessage(image("first"));
      await new Promise((resolve) => setTimeout(resolve, 400));
      await Promise.allSettled([first, receiveMessage(image("second"))]);

      expect(mocks.continueBotFlow).toHaveBeenCalledTimes(1);
      expect(mocks.continueBotFlow.mock.calls[0][0]).toMatchObject(files);
      expect(mocks.sessions.get(sessionId)?.isReplying).toBe(false);
    },
    10_000,
  );
});
