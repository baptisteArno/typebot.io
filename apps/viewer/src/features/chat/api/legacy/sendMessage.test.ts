import { beforeEach, describe, expect, it, mock } from "bun:test";

const sensitiveLogs = [
  {
    status: "success",
    description: "Webhook successfuly executed.",
    details: "https://api.example.com?key=integration-secret",
  },
  {
    status: "error",
    description: "Email not sent",
    details: "integration-secret",
  },
];
const visitorLog = {
  status: "error",
  description: "Could not find the next block",
};
const logs = [...sensitiveLogs, visitorLog];

const publicSettings = {
  general: { isBrandingEnabled: false },
  typingEmulation: { enabled: true, speed: 300 },
};
const publishedHeadCode = "<script>published()</script>";

const makeState = (resultId: string | undefined) => ({
  typebotsQueue: [{ resultId, answers: [], typebot: { id: "bot-id" } }],
});

let session: object | null;
let hasHeadCode: boolean;
const savedLogs: unknown[] = [];

mock.module("isolated-vm", () => ({
  default: {},
  Isolate: class {},
  Reference: class {},
}));
mock.module("@typebot.io/env", () => ({
  env: { NEXT_PUBLIC_VIEWER_URL: ["https://viewer.example.com"] },
}));
mock.module("@typebot.io/prisma", () => ({ default: {} }));
mock.module("@typebot.io/chat-session/queries/getSession", () => ({
  getSession: async () => session,
}));
mock.module("@typebot.io/runtime-session-store", () => ({
  getSessionStore: () => ({}),
  deleteSessionStore: () => {},
}));
mock.module("@typebot.io/bot-engine/startSession", () => ({
  startSession: async ({ startParams }: { startParams: { type: string } }) => ({
    typebot: {
      id: "bot-id",
      theme: {},
      settings: {
        ...publicSettings,
        metadata: { title: "Internal title", customHeadCode: "raw head code" },
        whatsApp: { isEnabled: true },
        security: { allowedOrigins: ["https://allowed.example.com"] },
      },
    },
    messages: [],
    logs,
    clientSideActions: hasHeadCode
      ? [
          {
            type: "startPropsToInject",
            startPropsToInject: { customHeadCode: publishedHeadCode },
          },
        ]
      : undefined,
    newSessionState: makeState(
      startParams.type === "live" ? "result-id" : undefined,
    ),
  }),
}));
mock.module("@typebot.io/bot-engine/continueBotFlow", () => ({
  continueBotFlow: async (_message: unknown, { state }: { state: object }) => ({
    messages: [],
    logs,
    newSessionState: state,
  }),
}));
mock.module("@typebot.io/bot-engine/parseDynamicTheme", () => ({
  parseDynamicTheme: () => undefined,
}));
mock.module("@typebot.io/bot-engine/saveStateToDatabase", () => ({
  saveStateToDatabase: async (props: {
    sessionId: { id: string };
    logs: unknown;
  }) => {
    savedLogs.push(props.logs);
    return { id: props.sessionId.id };
  },
}));

const { router } = await import("@/helpers/server/trpc");
const { sendMessageV1 } = await import("./sendMessageV1");
const { sendMessageV2 } = await import("./sendMessageV2");

const visitor = router({ v1: sendMessageV1, v2: sendMessageV2 }).createCaller({
  user: undefined,
  origin: undefined,
  iframeReferrerOrigin: undefined,
});

beforeEach(() => {
  session = null;
  hasHeadCode = true;
  savedLogs.length = 0;
});

for (const version of ["v1", "v2"] as const) {
  describe(`sendMessage ${version}`, () => {
    it("withholds sensitive logs from a visitor who starts a chat but still saves them", async () => {
      const reply = await visitor[version]({
        startParams: { typebot: "bot-public-id" },
      });

      expect(reply.logs).toEqual([visitorLog]);
      expect(savedLogs).toEqual([logs]);
    });

    it("withholds sensitive logs from a visitor who continues a chat but still saves them", async () => {
      session = { id: "session-id", state: makeState("result-id") };

      const reply = await visitor[version]({
        sessionId: "session-id",
        message: "Hi",
      });

      expect(reply.logs).toEqual([visitorLog]);
      expect(savedLogs).toEqual([logs]);
    });

    it("keeps every log in a preview", async () => {
      session = { id: "session-id", state: makeState(undefined) };

      const reply = await visitor[version]({
        sessionId: "session-id",
        message: "Hi",
      });

      expect(reply.logs).toEqual(logs);
    });
  });
}

it("returns through v2 only the settings startChat returns", async () => {
  const reply = await visitor.v2({ startParams: { typebot: "bot-public-id" } });

  expect(reply.typebot?.settings).toEqual(publicSettings);
});

it("adds through v1 only the head code startChat already publishes", async () => {
  const reply = await visitor.v1({ startParams: { typebot: "bot-public-id" } });

  expect(reply.typebot?.settings).toEqual({
    ...publicSettings,
    metadata: { customHeadCode: publishedHeadCode },
  });
});

it("always returns metadata through v1 for the embeds that read it unchecked", async () => {
  hasHeadCode = false;

  const reply = await visitor.v1({ startParams: { typebot: "bot-public-id" } });

  expect(reply.typebot?.settings.metadata).toEqual({});
});
