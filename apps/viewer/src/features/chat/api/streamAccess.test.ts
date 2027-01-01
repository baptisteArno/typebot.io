import { expect, it, mock } from "bun:test";

const chatBlock = {
  id: "chat",
  type: "openai",
  options: { action: "Create chat completion", credentialsId: "credentials" },
};
const typebotsQueue = [
  {
    answers: [],
    typebot: { id: "bot", groups: [{ id: "group", blocks: [chatBlock] }] },
  },
];
const previewedWithoutEditAccess = {
  previewUserId: "reader",
  currentBlockId: chatBlock.id,
  typebotsQueue,
};
const publishedWithoutCredentials = {
  currentBlockId: chatBlock.id,
  typebotsQueue: [{ ...typebotsQueue[0], resultId: "result" }],
};
let state: object = previewedWithoutEditAccess;

mock.module("isolated-vm", () => ({
  default: {},
  Isolate: class {},
  Reference: class {},
}));
mock.module("@typebot.io/env", () => ({ env: {} }));
mock.module("@typebot.io/prisma", () => ({
  default: {
    typebot: { findUnique: async () => null },
    credentials: { findUnique: async () => null },
    workspace: { findUnique: async () => null },
  },
}));
mock.module("@typebot.io/chat-session/queries/getSession", () => ({
  getSession: async () => ({ state }),
}));

const { POST: streamFromOldEmbeds } = await import(
  "@/app/api/integrations/openai/streamer/route"
);
const { POST: streamV1 } = await import(
  "@/app/api/v1/sessions/[sessionId]/streamMessage/route"
);
const { POST: streamV2 } = await import(
  "@/app/api/v2/sessions/[sessionId]/streamMessage/route"
);

const params = Promise.resolve({ sessionId: "session" });

it.each([
  ["old embeds", streamFromOldEmbeds],
  ["v1", (request: Request) => streamV1(request, { params })],
  ["v2", (request: Request) => streamV2(request, { params })],
])(
  "does not stream an AI answer to someone who can't edit the bot: %s",
  async (_, stream) => {
    const response = await stream(
      new Request("https://viewer.example.com", {
        method: "POST",
        body: JSON.stringify({ sessionId: "session" }),
      }),
    );

    expect(response.status).toBe(403);
  },
);

it("keeps the status of the other errors, which embeds don't retry", async () => {
  state = publishedWithoutCredentials;
  const response = await streamV2(
    new Request("https://viewer.example.com", { method: "POST" }),
    { params },
  );

  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({
    message: "Could not find credentials",
  });
});
