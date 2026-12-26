import { beforeEach, describe, expect, it, mock } from "bun:test";
import { SessionStore } from "@typebot.io/runtime-session-store";

const findPublicTypebotMock = mock();
const savedResults = new Map<string, { typebotId: string; email: string }>();
const loggedResumes: unknown[] = [];

mock.module("@typebot.io/env", () => ({
  env: {
    ...process.env,
    NEXT_PUBLIC_VIEWER_URL: ["https://typebot.co"],
  },
}));

mock.module("@typebot.io/prisma", () => ({
  default: {
    customDomain: {
      findFirst: async ({ where }: { where: { name: { in: string[] } } }) =>
        where.name.in.some((hostname) => hostname === "bots.example.com")
          ? { name: "bots.example.com" }
          : null,
    },
    result: {
      findFirst: async ({
        where: { id, typebotId },
      }: {
        where: { id: string; typebotId: string };
      }) => {
        const result = savedResults.get(id);
        if (!result || result.typebotId !== typebotId) return null;
        return {
          id,
          hasStarted: true,
          variables: [{ id: "email", name: "Email", value: result.email }],
          answers: [],
          answersV2: [],
        };
      },
    },
  },
}));

mock.module("@typebot.io/telemetry/logResultResume", () => ({
  logResultResume: (resume: unknown) => loggedResumes.push(resume),
}));

mock.module("./queries/findPublicTypebot", () => ({
  findPublicTypebot: findPublicTypebotMock,
}));

const { startSession } = await import("./startSession");
const { createResultKey, getResultIdFromKey } = await import(
  "./helpers/resultKey"
);

const startLiveSession = (requestHost: { host: string }) =>
  startSession({
    version: 2,
    sessionStore: new SessionStore(),
    startParams: {
      type: "live",
      requestHost,
      publicId: "foreign-bot",
      isOnlyRegistering: false,
      isStreamEnabled: false,
      textBubbleContentFormat: "richText",
    },
  }).then(
    () => undefined,
    (error: { code?: string; status?: number; message?: string }) => ({
      code: error.code,
      status: error.status,
      message: error.message,
    }),
  );

describe("startSession on a custom domain", () => {
  it("answers for a bot of another domain exactly like for a missing bot", async () => {
    findPublicTypebotMock.mockResolvedValue(null);
    const missingBotError = await startLiveSession({
      host: "bots.example.com",
    });

    findPublicTypebotMock.mockResolvedValue({
      id: "public-typebot-id",
      typebotId: "typebot-id",
      lastActivityAt: new Date(),
      typebot: {
        customDomain: "chat.other-company.com",
        isArchived: false,
        isClosed: false,
        workspace: { isQuarantined: false, isSuspended: false },
      },
    });
    const foreignBotError = await startLiveSession({
      host: "bots.example.com",
    });

    expect(missingBotError).toEqual({
      code: "NOT_FOUND",
      status: 404,
      message: "Typebot not found",
    });
    expect(foreignBotError).toEqual(missingBotError);
  });
});

describe("startSession on a bot that remembers its users", () => {
  const startRememberedSession = async (
    params: { resultId?: string; resultKey?: string; origin?: string } = {},
  ) => {
    findPublicTypebotMock.mockResolvedValue(rememberingPublicTypebot);
    const { resultId, resultKey, messages, newSessionState } =
      await startSession({
        version: 2,
        sessionStore: new SessionStore(),
        startParams: {
          type: "live",
          publicId: "remembering-bot",
          isOnlyRegistering: false,
          isStreamEnabled: false,
          textBubbleContentFormat: "markdown",
          ...params,
        },
      });
    return {
      resultId,
      resultKey,
      greeting: messages.map((message) =>
        message.type === "text" && message.content.type === "markdown"
          ? message.content.markdown
          : undefined,
      ),
      newSessionState,
    };
  };

  beforeEach(() => {
    savedResults.clear();
    loggedResumes.length = 0;
  });

  it("returns the key of a new result without saving it in the session", async () => {
    const { resultId, resultKey, newSessionState } =
      await startRememberedSession();

    expect(resultKey).toBeString();
    expect(resultId).toBe(getResultIdFromKey(resultKey ?? ""));
    expect(resultId).toMatch(/^r[0-9a-f]{32}$/);
    expect(JSON.stringify(newSessionState)).not.toContain(resultKey ?? "");
    expect(loggedResumes).toEqual([]);
  });

  it("resumes a result with its key", async () => {
    const resultKey = createResultKey();
    const resultId = getResultIdFromKey(resultKey);
    savedResults.set(resultId, { typebotId: "bot-id", email: "ada@test.com" });

    expect(
      await startRememberedSession({
        resultId,
        resultKey,
        origin: "https://example.com",
      }),
    ).toMatchObject({ resultId, resultKey, greeting: ["Hi ada@test.com"] });
    expect(loggedResumes).toEqual([
      {
        typebotId: "bot-id",
        keyStatus: "valid",
        isResultIdDerivedFromKey: true,
        hasOrigin: true,
      },
    ]);
  });

  it.each([
    { keyStatus: "missing", resultKey: undefined },
    { keyStatus: "invalid", resultKey: "another-key" },
  ])("still resumes a result with a $keyStatus key, without returning its key", async ({
    keyStatus,
    resultKey,
  }) => {
    const resultId = getResultIdFromKey(createResultKey());
    savedResults.set(resultId, { typebotId: "bot-id", email: "ada@test.com" });

    const session = await startRememberedSession({ resultId, resultKey });

    expect(session).toMatchObject({ resultId, greeting: ["Hi ada@test.com"] });
    expect(session.resultKey).toBeUndefined();
    expect(loggedResumes).toEqual([
      {
        typebotId: "bot-id",
        keyStatus,
        isResultIdDerivedFromKey: true,
        hasOrigin: false,
      },
    ]);
  });

  it("still resumes a result created before keys existed", async () => {
    const resultId = "cm5abcdefghijklmnopqrstu";
    savedResults.set(resultId, { typebotId: "bot-id", email: "ada@test.com" });

    const session = await startRememberedSession({ resultId });

    expect(session).toMatchObject({ resultId, greeting: ["Hi ada@test.com"] });
    expect(session.resultKey).toBeUndefined();
    expect(loggedResumes).toEqual([
      {
        typebotId: "bot-id",
        keyStatus: "missing",
        isResultIdDerivedFromKey: false,
        hasOrigin: false,
      },
    ]);
  });

  it("starts a new result when the requested one belongs to another bot", async () => {
    const resultKey = createResultKey();
    const resultId = getResultIdFromKey(resultKey);
    savedResults.set(resultId, {
      typebotId: "other-bot-id",
      email: "ada@test.com",
    });

    const session = await startRememberedSession({ resultId, resultKey });

    expect(session.resultId).not.toBe(resultId);
    expect(session.resultKey).not.toBe(resultKey);
    expect(session.greeting).toEqual(["Hi "]);
    expect(loggedResumes).toEqual([]);
  });
});

const rememberingPublicTypebot = {
  id: "public-bot-id",
  typebotId: "bot-id",
  version: "6.1",
  lastActivityAt: new Date(),
  updatedAt: new Date(),
  groups: [
    {
      id: "group",
      title: "Group",
      graphCoordinates: { x: 0, y: 0 },
      blocks: [
        {
          id: "greeting",
          type: "text",
          content: {
            richText: [{ type: "p", children: [{ text: "Hi {{Email}}" }] }],
          },
        },
        { id: "input", type: "text input" },
      ],
    },
  ],
  events: [
    {
      id: "start",
      type: "start",
      graphCoordinates: { x: 0, y: 0 },
      outgoingEdgeId: "edge",
    },
  ],
  edges: [{ id: "edge", from: { eventId: "start" }, to: { groupId: "group" } }],
  variables: [{ id: "email", name: "Email" }],
  theme: {},
  settings: { general: { rememberUser: { isEnabled: true } } },
  typebot: {
    workspaceId: "workspace-id",
    customDomain: null,
    isArchived: false,
    isClosed: false,
    workspace: {
      id: "workspace-id",
      plan: "PRO",
      customChatsLimit: null,
      isQuarantined: false,
      isSuspended: false,
    },
  },
};
