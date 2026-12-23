import { expect, it, mock } from "bun:test";

const env = {
  S3_ENDPOINT: "s3.example.com",
  S3_ACCESS_KEY: "key",
  S3_SECRET_KEY: "secret",
  NEXT_PUBLIC_VIEWER_URL: ["https://viewer.example.com"],
};

mock.module("isolated-vm", () => ({
  default: {},
  Isolate: class {},
  Reference: class {},
}));
mock.module("@typebot.io/env", () => ({ env }));
mock.module("@typebot.io/prisma", () => ({ default: {} }));
mock.module("@typebot.io/chat-session/queries/getSession", () => ({
  getSession: async () => ({
    id: "session-id",
    updatedAt: new Date(),
    state: {
      currentBlockId: "block-id",
      whatsApp: { contact: { name: "Jane", phoneNumber: "33612345678" } },
      typebotsQueue: [
        {
          resultId: "result-id",
          answers: [],
          typebot: { id: "bot-id", version: "6.1", groups: [] },
        },
      ],
    },
  }),
}));

const savedSessionIds: string[] = [];
mock.module("@typebot.io/bot-engine/startSession", () => ({
  startSession: async () => ({
    typebot: { id: "bot-id", version: "6.1", theme: {}, settings: {} },
    messages: [],
    newSessionState: { typebotsQueue: [{ answers: [] }] },
  }),
}));
mock.module("@typebot.io/bot-engine/saveStateToDatabase", () => ({
  saveStateToDatabase: async (props: { sessionId: { id: string } }) => {
    savedSessionIds.push(props.sessionId.id);
    return { id: props.sessionId.id };
  },
}));

const { router } = await import("@/helpers/server/trpc");
const { continueChat } = await import("./continueChat");
const { startChatPreview } = await import("./startChatPreview");
const { saveClientLogs } = await import("./saveClientLogs");
const { saveClientLogsV1 } = await import("./legacy/saveClientLogsV1");
const { generateUploadUrl } = await import(
  "@/features/fileUpload/api/generateUploadUrl"
);
const { generateUploadUrlV1 } = await import(
  "@/features/fileUpload/api/deprecated/generateUploadUrlV1"
);
const { generateUploadUrlV2 } = await import(
  "@/features/fileUpload/api/deprecated/generateUploadUrlV2"
);
const { getMessageStream } = await import(
  "@typebot.io/bot-engine/apiHandlers/getMessageStream"
);
const { POST: streamOpenAI } = await import(
  "@/app/api/integrations/openai/streamer/route"
);

const visitor = router({
  continueChat,
  startChatPreview,
  saveClientLogs,
  saveClientLogsV1,
  generateUploadUrl,
  generateUploadUrlV1,
  generateUploadUrlV2,
}).createCaller({
  user: undefined,
  origin: undefined,
  iframeReferrerOrigin: undefined,
});

const sessionId = "session-id";
const upload = { sessionId, fileName: "file.png" };

it.each([
  ["continueChat", () => visitor.continueChat({ sessionId })],
  [
    "saveClientLogs",
    () => visitor.saveClientLogs({ sessionId, clientLogs: [] }),
  ],
  [
    "saveClientLogsV1",
    () => visitor.saveClientLogsV1({ sessionId, clientLogs: [] }),
  ],
])("%s does not find a WhatsApp session", async (_name, callEndpoint) => {
  await expect(callEndpoint()).rejects.toMatchObject({
    code: "NOT_FOUND",
    message: "Session not found.",
  });
});

it.each([
  [
    "generateUploadUrl",
    () => visitor.generateUploadUrl({ ...upload, blockId: "block-id" }),
  ],
  [
    "generateUploadUrlV1",
    () => visitor.generateUploadUrlV1({ filePathProps: upload }),
  ],
  ["generateUploadUrlV2", () => visitor.generateUploadUrlV2(upload)],
])("%s does not find a WhatsApp session", async (_name, callEndpoint) => {
  await expect(callEndpoint()).rejects.toMatchObject({
    message: "Can't find session",
  });
});

it("never starts a preview over an existing session", async () => {
  const reply = await visitor.startChatPreview({
    typebotId: "bot-id",
    sessionId,
  });

  expect(reply.sessionId).not.toBe(sessionId);
  expect(savedSessionIds).toEqual([reply.sessionId]);
});

it("streams nothing from a WhatsApp session", async () => {
  expect(await getMessageStream({ sessionId, messages: undefined })).toEqual({
    status: 404,
    message: "Could not find session",
  });

  const response = await streamOpenAI(
    new Request("https://viewer.example.com", {
      method: "POST",
      body: JSON.stringify({ sessionId }),
    }),
  );
  expect(await response.json()).toEqual({ message: "No state found" });
});
