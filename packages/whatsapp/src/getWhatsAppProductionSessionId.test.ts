import { beforeEach, describe, expect, it, vi } from "vitest";
import { getWhatsAppProductionSessionId } from "./getWhatsAppProductionSessionId";

const mocks = vi.hoisted(() => ({
  findChatSession: vi.fn(),
  findTypebot: vi.fn(),
  getSession: vi.fn(),
}));

vi.mock("@typebot.io/prisma", () => ({
  default: {
    chatSession: { findUnique: mocks.findChatSession },
    typebot: { findFirst: mocks.findTypebot },
  },
}));
vi.mock("@typebot.io/chat-session/queries/getSession", () => ({
  getSession: mocks.getSession,
}));

const connection = { workspaceId: "workspace", credentialsId: "credentials" };
const sessionId = "whatsapp-credentials-123-15550102030";
const formerSessionId = "wa-123-15550102030";
const hour = 60 * 60 * 1000;

const storeFormerSession = ({
  updatedAt = new Date(),
  expiryTimeout = hour,
}: {
  updatedAt?: Date;
  expiryTimeout?: number | null;
} = {}) =>
  mocks.getSession.mockImplementation(async (id: string) =>
    id === formerSessionId
      ? {
          updatedAt,
          state: {
            expiryTimeout: expiryTimeout ?? undefined,
            typebotsQueue: [
              { typebot: { id: "linked" } },
              { typebot: { id: "started" } },
            ],
          },
        }
      : null,
  );

const storeStartedTypebot = (owner: typeof connection) =>
  mocks.findTypebot.mockImplementation(async ({ where }) =>
    where.id === "started" &&
    where.workspaceId === owner.workspaceId &&
    where.whatsAppCredentialsId === owner.credentialsId
      ? { id: "started" }
      : null,
  );

const getSessionId = () =>
  getWhatsAppProductionSessionId({
    ...connection,
    phoneNumberId: "123",
    from: "15550102030",
  });

describe("getWhatsAppProductionSessionId", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.findChatSession.mockResolvedValue(null);
    mocks.getSession.mockResolvedValue(null);
    storeStartedTypebot(connection);
  });

  it("holds the connection ID", async () => {
    expect(await getSessionId()).toBe(sessionId);
  });

  it("continues a conversation started under the former ID", async () => {
    storeFormerSession();

    expect(await getSessionId()).toBe(formerSessionId);
  });

  it("prefers the conversation that holds the connection ID", async () => {
    storeFormerSession();
    mocks.findChatSession.mockImplementation(async ({ where }) =>
      where.id === sessionId ? { id: sessionId } : null,
    );

    expect(await getSessionId()).toBe(sessionId);
  });

  it.each([
    ["another workspace", { ...connection, workspaceId: "other" }],
    ["the same workspace", { ...connection, credentialsId: "other" }],
  ])(
    "does not continue the former conversation of a connection in %s",
    async (_, owner) => {
      storeFormerSession();
      storeStartedTypebot(owner);

      expect(await getSessionId()).toBe(sessionId);
    },
  );

  it.each([
    ["has expired", { updatedAt: new Date(Date.now() - 2 * hour) }],
    ["was not started from WhatsApp", { expiryTimeout: null }],
  ])("does not continue a former session that %s", async (_, session) => {
    storeFormerSession(session);

    expect(await getSessionId()).toBe(sessionId);
  });
});
