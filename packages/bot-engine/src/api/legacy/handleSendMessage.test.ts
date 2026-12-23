import { beforeEach, describe, expect, it, mock } from "bun:test";
import { call } from "@orpc/server";
import type { SessionState } from "@typebot.io/chat-session/schemas";
import { createContext } from "@typebot.io/config/orpc/viewer/context";
import { EventType } from "@typebot.io/events/constants";
import type { LogInSession } from "@typebot.io/logs/schemas";
import type { Settings } from "@typebot.io/settings/schemas";

const sensitiveLogs: LogInSession[] = [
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
const visitorLog: LogInSession = {
  status: "error",
  description: "Could not find the next block",
};
const logs = [...sensitiveLogs, visitorLog];

const publicSettings: Settings = {
  general: { isBrandingEnabled: false, rememberUser: { isEnabled: true } },
  typingEmulation: { enabled: true, speed: 300 },
};
const withheldSettings: Settings = {
  metadata: { title: "Internal title", customHeadCode: "raw head code" },
  whatsApp: {
    isEnabled: true,
    errorAndMarketingStatusWebhookForwardUrl: "https://hooks.example.com",
  },
  publicShare: { isEnabled: true },
  security: { allowedOrigins: ["https://allowed.example.com"] },
};
const publishedHeadCode = "<script>published()</script>";

const makeState = (resultId: string | undefined): SessionState => ({
  version: "3",
  workspaceId: "workspace-id",
  typebotsQueue: [
    {
      resultId,
      answers: [],
      typebot: {
        version: "6.1",
        id: "bot-id",
        groups: [],
        events: [
          {
            id: "start",
            type: EventType.START,
            graphCoordinates: { x: 0, y: 0 },
          },
        ],
        edges: [],
        variables: [],
      },
    },
  ],
});

let settings: Settings;
let hasHeadCode: boolean;
let allowedOrigins: string[] | undefined;
let session: { id: string; updatedAt: Date; state: SessionState } | null;
const savedLogs: (LogInSession[] | undefined)[] = [];

mock.module("@typebot.io/env", () => ({
  env: { NEXT_PUBLIC_VIEWER_URL: ["https://viewer.example.com"] },
}));
mock.module("@typebot.io/prisma", () => ({ default: {} }));
mock.module("@typebot.io/chat-session/queries/getSession", () => ({
  getSession: async () => session,
}));
mock.module("../../startSession", () => ({
  startSession: async ({ startParams }: { startParams: { type: string } }) => ({
    typebot: { id: "bot-id", version: "6.1", theme: {}, settings },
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
    newSessionState: {
      ...makeState(startParams.type === "live" ? "result-id" : undefined),
      allowedOrigins,
    },
  }),
}));
mock.module("../../continueBotFlow", () => ({
  continueBotFlow: async () => ({
    messages: [],
    logs,
    newSessionState: session?.state,
  }),
}));
mock.module("../../parseDynamicTheme", () => ({
  parseDynamicTheme: () => undefined,
}));
mock.module("@typebot.io/runtime-session-store", () => ({
  withSessionStore: async (_id: string, run: (store: object) => unknown) =>
    run({}),
}));
mock.module("../../saveStateToDatabase", () => ({
  saveStateToDatabase: async ({
    sessionId,
    logs,
  }: {
    sessionId: { id: string };
    logs: LogInSession[] | undefined;
  }) => {
    savedLogs.push(logs);
    return { id: sessionId.id };
  },
}));

const { chatRouter } = await import("../router");
const { sendMessageInputSchema } = await import("../../schemas/legacy/schema");

const makeContext = (
  user: { id: string; email: string } | null,
  headers?: Record<string, string>,
) => ({
  context: createContext({
    req: new Request("https://viewer.example.com/api/sendMessage", { headers }),
    authenticate: async () => user,
  }),
});
const visitor = makeContext(null);
const builderUser = makeContext({ id: "user-id", email: "user@example.com" });

const endpoints = [
  { version: "v1", procedure: chatRouter.sendMessageV1Procedure },
  { version: "v2", procedure: chatRouter.sendMessageV2Procedure },
] as const;

beforeEach(() => {
  settings = { ...publicSettings, ...withheldSettings };
  hasHeadCode = true;
  allowedOrigins = undefined;
  session = null;
  savedLogs.length = 0;
});

for (const { version, procedure } of endpoints) {
  describe(`sendMessage ${version}`, () => {
    it("withholds sensitive logs from a visitor who starts a chat but still saves them", async () => {
      const reply = await call(
        procedure,
        sendMessageInputSchema.parse({
          startParams: { typebot: "bot-public-id" },
        }),
        visitor,
      );

      expect(reply.logs).toEqual([visitorLog]);
      expect(savedLogs).toEqual([logs]);
    });

    it("withholds sensitive logs from a visitor who continues a chat but still saves them", async () => {
      session = {
        id: "session-id",
        updatedAt: new Date(),
        state: makeState("result-id"),
      };

      const reply = await call(
        procedure,
        sendMessageInputSchema.parse({
          sessionId: "session-id",
          message: "Hi",
        }),
        visitor,
      );

      expect(reply.logs).toEqual([visitorLog]);
      expect(savedLogs).toEqual([logs]);
    });

    it("starts a chat only from the origins the bot allows", async () => {
      allowedOrigins = ["https://allowed.example.com"];
      const start = (headers?: Record<string, string>) =>
        call(
          procedure,
          sendMessageInputSchema.parse({
            startParams: { typebot: "bot-public-id" },
          }),
          makeContext(null, headers),
        );

      await expect(
        start({ origin: "https://other.example.com" }),
      ).rejects.toMatchObject({ code: "FORBIDDEN" });
      expect(savedLogs).toEqual([]);

      await start({ origin: "https://allowed.example.com" });
      await start({
        origin: "https://viewer.example.com",
        "x-typebot-iframe-referrer-origin": "https://allowed.example.com",
      });
      // Server-side integrations send no origin.
      await start();
      expect(savedLogs).toHaveLength(3);
    });

    it("keeps every log in a builder preview", async () => {
      const start = await call(
        procedure,
        sendMessageInputSchema.parse({
          startParams: { typebot: "bot-id", isPreview: true },
        }),
        builderUser,
      );
      session = {
        id: "session-id",
        updatedAt: new Date(),
        state: makeState(undefined),
      };
      const continuation = await call(
        procedure,
        sendMessageInputSchema.parse({
          sessionId: "session-id",
          message: "Hi",
        }),
        builderUser,
      );

      expect(start.logs).toEqual(logs);
      expect(continuation.logs).toEqual(logs);
    });
  });
}

it("returns through v2 only the settings startChat returns", async () => {
  const reply = await call(
    chatRouter.sendMessageV2Procedure,
    sendMessageInputSchema.parse({ startParams: { typebot: "bot-public-id" } }),
    visitor,
  );

  expect(reply.typebot?.settings).toEqual(publicSettings);
});

it("adds through v1 only the head code startChat already publishes", async () => {
  const reply = await call(
    chatRouter.sendMessageV1Procedure,
    sendMessageInputSchema.parse({ startParams: { typebot: "bot-public-id" } }),
    visitor,
  );

  expect(reply.typebot?.settings).toEqual({
    ...publicSettings,
    metadata: { customHeadCode: publishedHeadCode },
  });
});

it("always returns metadata through v1 for the embeds that read it unchecked", async () => {
  settings = publicSettings;
  hasHeadCode = false;

  const reply = await call(
    chatRouter.sendMessageV1Procedure,
    sendMessageInputSchema.parse({ startParams: { typebot: "bot-public-id" } }),
    visitor,
  );

  expect(reply.typebot?.settings.metadata).toEqual({
    customHeadCode: undefined,
  });
});
