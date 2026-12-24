import { beforeEach, describe, expect, it, vi } from "vitest";
import { resumeWhatsAppFlow } from "./resumeWhatsAppFlow";
import { WhatsAppError } from "./WhatsAppError";

const mocks = vi.hoisted(() => ({
  getSession: vi.fn(),
  upsertSession: vi.fn(),
  continueBotFlow: vi.fn(),
  startWhatsAppSession: vi.fn(),
}));

vi.mock("@typebot.io/env", () => ({
  env: {
    META_SYSTEM_USER_TOKEN: "token",
    WHATSAPP_PREVIEW_FROM_PHONE_NUMBER_ID: "phone-number-id",
  },
}));
vi.mock("@typebot.io/lib/redis", () => ({ default: undefined }));
vi.mock("@typebot.io/lib/s3/uploadFileToBucket", () => ({
  uploadFileToBucket: vi.fn(),
}));
vi.mock("@typebot.io/chat-session/queries/getSession", () => ({
  getSession: mocks.getSession,
}));
vi.mock("@typebot.io/chat-session/queries/upsertSession", () => ({
  upsertSession: mocks.upsertSession,
}));
vi.mock("@typebot.io/runtime-session-store", () => ({
  getSessionStore: () => ({}),
  deleteSessionStore: () => {},
}));
vi.mock("@typebot.io/bot-engine/continueBotFlow", () => ({
  continueBotFlow: mocks.continueBotFlow,
}));
vi.mock("@typebot.io/bot-engine/saveStateToDatabase", () => ({
  saveStateToDatabase: vi.fn(),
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
  sendChatReplyToWhatsApp: vi.fn(),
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

const receiveMessage = (
  props?: Partial<Parameters<typeof resumeWhatsAppFlow>[0]>,
) =>
  resumeWhatsAppFlow({
    sessionId: "whatsapp-credentials-id-phone-number-id-33612345678",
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

const storeSession = (state: object, isReplying = false) =>
  mocks.getSession.mockResolvedValue({
    state,
    isReplying,
    updatedAt: new Date(),
  });

describe("resumeWhatsAppFlow", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.continueBotFlow.mockResolvedValue(flowResponse);
    mocks.startWhatsAppSession.mockResolvedValue(flowResponse);
  });

  it("continues a session started from WhatsApp", async () => {
    storeSession({
      ...webSessionState,
      whatsApp: { contact },
      expiryTimeout: 60_000,
    });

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
      storeSession(state, isReplying);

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

    await expect(
      receiveMessage({ contact: undefined, callFrom: "webhook" }),
    ).rejects.toThrowError(WhatsAppError);

    expect(mocks.continueBotFlow).not.toHaveBeenCalled();
    expect(mocks.upsertSession).not.toHaveBeenCalled();
  });

  it("refuses a webhook response to a web session without changing it", async () => {
    storeSession({ ...webSessionState, whatsApp: { contact } });

    await expect(
      receiveMessage({ contact: undefined, callFrom: "webhook" }),
    ).rejects.toThrowError(WhatsAppError);

    expect(mocks.continueBotFlow).not.toHaveBeenCalled();
    expect(mocks.upsertSession).not.toHaveBeenCalled();
  });
});
