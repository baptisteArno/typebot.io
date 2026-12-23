import type {} from "@typebot.io/config/tests/globalSetup";
import { encrypt } from "@typebot.io/credentials/encrypt";
import prisma from "@typebot.io/prisma";
import { JsonNull } from "@typebot.io/prisma/enum";
import {
  afterAll,
  afterEach,
  beforeEach,
  describe,
  expect,
  inject,
  it,
  vi,
} from "vitest";
import { handleProductionWebhookRequest } from "./handleProductionWebhookRequest";

const mocks = vi.hoisted(() => {
  const redisLists = new Map<string, string[]>();
  return {
    backgroundTasks: [] as Promise<void>[],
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
  };
});

vi.mock("@typebot.io/env", () => ({
  env: {
    ENCRYPTION_SECRET: "12345678901234567890123456789012",
    WHATSAPP_CLOUD_API_URL: "https://graph.example.com",
    NEXTAUTH_URL: "http://localhost:3000",
    NEXT_PUBLIC_VIEWER_URL: ["http://localhost:3001"],
  },
}));
vi.mock("@typebot.io/prisma", async () => {
  const { PrismaClient } = await import("@prisma/client");
  const { createPrismaAdapter } = await import(
    "@typebot.io/prisma/createPrismaAdapter"
  );
  return {
    default: new PrismaClient({
      adapter: createPrismaAdapter(inject("pgContainerDatabaseUri")),
    }),
  };
});
vi.mock("@typebot.io/lib/redis", () => ({ default: mocks.redis }));
vi.mock("@sentry/nextjs", () => ({
  setUser: vi.fn(),
  addBreadcrumb: vi.fn(),
  captureException: vi.fn(),
  captureMessage: vi.fn(),
}));
vi.mock("../forwardWhatsAppWebhooks", () => ({
  forwardWhatsAppWebhooks: vi.fn(),
}));
vi.mock("next/server", () => ({
  after: (task: () => Promise<void>) => {
    mocks.backgroundTasks.push(task());
  },
}));

const id = "wa-production";
const phone = "33612345678";
const sessionId = `whatsapp-${id}-phone-number-id-${phone}`;
const longAgo = new Date(Date.now() - 365 * 24 * 60 * 60 * 1000);

const sentTexts: string[] = [];
let isMetaAvailable: boolean;

const text = (body: string) => ({ type: "text", text: { body } });
const image = (mediaId: string) => ({
  type: "image",
  image: { id: mediaId, mime_type: "image/jpeg" },
});

const receiveMessage = (message: object) =>
  handleProductionWebhookRequest({
    input: {
      params: { workspaceId: id, credentialsId: id },
      headers: {},
      body: JSON.stringify({
        entry: [
          {
            changes: [
              {
                value: {
                  metadata: { phone_number_id: "phone-number-id" },
                  contacts: [{ profile: { name: "Jane" } }],
                  messages: [
                    {
                      from: phone,
                      timestamp: String(Math.floor(Date.now() / 1000)),
                      ...message,
                    },
                  ],
                },
              },
            ],
          },
        ],
      }),
    },
  });

const receiveMessages = async (...messages: object[]) => {
  await Promise.all(messages.map(receiveMessage));
  await Promise.all(mocks.backgroundTasks);
};

/** Every message has read the stored session before any of them starts a bot. */
const receiveSimultaneousFirstMessages = async (...messages: object[]) => {
  const { promise: allLookingForBot, resolve } = Promise.withResolvers<void>();
  const findBots = prisma.publicTypebot.findMany;
  let lookupCount = 0;
  const spy = vi.spyOn(prisma.publicTypebot, "findMany").mockImplementation(((
    args: Parameters<typeof findBots>[0],
  ) => {
    lookupCount += 1;
    if (lookupCount === messages.length) resolve();
    return allLookingForBot.then(() => findBots(args));
  }) as never);
  try {
    await receiveMessages(...messages);
  } finally {
    spy.mockRestore();
  }
};

/** Every message has read the waiting session before any of them answers. */
const receiveSimultaneousAnswers = async (...messages: object[]) => {
  const { promise: allRead, resolve } = Promise.withResolvers<void>();
  const claimTurn = prisma.chatSession.updateMany;
  let claimCount = 0;
  const spy = vi.spyOn(prisma.chatSession, "updateMany").mockImplementation(((
    args: Parameters<typeof claimTurn>[0],
  ) => {
    claimCount += 1;
    if (claimCount === messages.length) resolve();
    return allRead.then(() => claimTurn(args));
  }) as never);
  try {
    await receiveMessages(...messages);
  } finally {
    spy.mockRestore();
  }
};

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const countResults = () => prisma.result.count({ where: { typebotId: id } });

const startEvent = {
  id: "start",
  type: "start",
  graphCoordinates: { x: 0, y: 0 },
  outgoingEdgeId: "start-edge",
};

const createBot = async (inputBlock: object = { type: "text input" }) => {
  const textBubble = (blockId: string, content: string) => ({
    id: blockId,
    type: "text",
    content: { richText: [{ type: "p", children: [{ text: content }] }] },
  });
  const group = (groupId: string, blocks: object[]) => ({
    id: groupId,
    title: groupId,
    graphCoordinates: { x: 0, y: 0 },
    blocks,
  });
  const flow = {
    version: "6.1",
    events: [startEvent],
    groups: [
      group("welcome", [
        textBubble("welcome-bubble", "Welcome"),
        { id: "input", outgoingEdgeId: "edge", ...inputBlock },
      ]),
      group("answered", [
        textBubble("answered-bubble", "Got your answer"),
        { ...inputBlock, id: "last-input" },
      ]),
    ],
    edges: [
      {
        id: "start-edge",
        from: { eventId: "start" },
        to: { groupId: "welcome" },
      },
      { id: "edge", from: { blockId: "input" }, to: { groupId: "answered" } },
    ],
    variables: [],
    theme: {},
    settings: {
      typingEmulation: { enabled: false },
      whatsApp: { isEnabled: true },
    },
  };
  await prisma.typebot.create({
    data: {
      id,
      name: id,
      publicId: id,
      workspaceId: id,
      whatsAppCredentialsId: id,
      ...flow,
      publishedTypebot: { create: flow },
    },
  });
};

const sessionStartedFrom = (
  origin: "WhatsApp" | "the web",
  workspaceId = id,
) => ({
  version: "3",
  workspaceId,
  typebotsQueue: [
    {
      typebot: {
        id,
        version: "6.1",
        groups: [],
        events: [startEvent],
        edges: [],
        variables: [],
      },
      answers: [],
    },
  ],
  expiryTimeout: origin === "WhatsApp" ? 60 * 60 * 1000 : undefined,
});

describe("WhatsApp production", () => {
  beforeEach(async () => {
    mocks.backgroundTasks.length = 0;
    sentTexts.length = 0;
    isMetaAvailable = true;
    vi.stubGlobal(
      "fetch",
      async (...args: ConstructorParameters<typeof Request>) => {
        if (!isMetaAvailable) return new Response(null, { status: 400 });
        const { text } = await new Request(...args).json();
        if (text) sentTexts.push(text.body);
        return Response.json({});
      },
    );
    await prisma.chatSession.deleteMany({ where: { id: sessionId } });
    await prisma.workspace.deleteMany({ where: { id } });
    await prisma.workspace.create({ data: { id, name: id } });
    const { encryptedData, iv } = await encrypt({
      provider: "meta",
      systemUserAccessToken: "token",
      phoneNumberId: "phone-number-id",
    });
    await prisma.credentials.create({
      data: {
        id,
        workspaceId: id,
        name: id,
        type: "whatsApp",
        data: encryptedData,
        iv,
      },
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  afterAll(() => prisma.$disconnect());

  it.each([
    { stored: "no session" },
    {
      stored: "an expired session",
      session: { state: sessionStartedFrom("WhatsApp"), updatedAt: longAgo },
    },
    {
      stored: "a session not started from WhatsApp",
      session: { state: sessionStartedFrom("the web") },
    },
    {
      stored: "a start abandoned long ago",
      session: { state: JsonNull, isReplying: true, updatedAt: longAgo },
    },
    {
      stored: "a session whose workspace is gone",
      session: { state: sessionStartedFrom("WhatsApp", "deleted-workspace") },
    },
  ])("starts the bot once for simultaneous first messages with $stored", async ({
    session,
  }) => {
    await createBot();
    if (session)
      await prisma.chatSession.create({ data: { id: sessionId, ...session } });

    await receiveSimultaneousFirstMessages(text("Hi"), text("Hello?"));
    expect(sentTexts).toEqual(["Welcome"]);
    expect(await countResults()).toBe(1);

    await receiveMessages(text("My answer"));
    expect(sentTexts).toEqual(["Welcome", "Got your answer"]);
    expect(await countResults()).toBe(1);
  });

  it("starts the bot on the message that follows one no bot answered", async () => {
    await receiveMessages(text("Hi"));
    expect(sentTexts).toEqual([]);

    await createBot();
    await receiveMessages(text("Hello?"));
    expect(sentTexts).toEqual(["Welcome"]);
  });

  it.each([
    { stored: "no session" },
    {
      stored: "an expired session",
      session: { state: sessionStartedFrom("WhatsApp"), updatedAt: longAgo },
    },
  ])("starts the bot on the message that follows a failed start with $stored", async ({
    session,
  }) => {
    await createBot();
    if (session)
      await prisma.chatSession.create({ data: { id: sessionId, ...session } });
    isMetaAvailable = false;
    await receiveMessages(text("Hi"));
    expect(sentTexts).toEqual([]);

    isMetaAvailable = true;
    await receiveMessages(text("Hello?"));
    expect(sentTexts).toEqual(["Welcome"]);
    expect(await countResults()).toBe(1);
  });

  it.each([
    { sent: "two images", messages: [image("first"), image("second")] },
    { sent: "an image and a text", messages: [image("first"), text("Hi")] },
    {
      sent: "a text and two images",
      messages: [text("Hi"), image("first"), image("second")],
    },
  ])("starts the bot once for $sent sent as first messages", async ({
    messages,
  }) => {
    await createBot();
    await receiveSimultaneousFirstMessages(...messages);
    expect(sentTexts).toEqual(["Welcome"]);
    expect(await countResults()).toBe(1);

    await receiveMessages(text("My answer"));
    expect(sentTexts).toEqual(["Welcome", "Got your answer"]);
  }, 15_000);

  it("does not answer the bot with an image that lost the start to a text", async () => {
    await createBot({
      type: "text input",
      options: { attachments: { isEnabled: true } },
    });
    const { promise: botStarting, resolve: botStarted } =
      Promise.withResolvers<void>();
    const { promise: imageReceiving, resolve: imageReceived } =
      Promise.withResolvers<void>();
    const findBots = prisma.publicTypebot.findMany;
    vi.spyOn(prisma.publicTypebot, "findMany").mockImplementationOnce(((
      args: Parameters<typeof findBots>[0],
    ) => {
      imageReceived();
      return botStarting.then(() => findBots(args));
    }) as never);
    await receiveMessage(image("first"));
    await imageReceiving;
    await receiveMessage(text("Hi"));
    await mocks.backgroundTasks.at(-1);
    botStarted();
    await receiveMessages(image("second"));

    expect(sentTexts).toEqual(["Welcome", "Got your answer"]);
    const [answer] = await prisma.answerV2.findMany({
      where: { result: { typebotId: id } },
    });
    expect(answer.attachedFileUrls).toEqual([
      expect.stringContaining("second.jpeg"),
    ]);
  }, 15_000);

  it("starts the bot on the message that follows a failed start from two images", async () => {
    await createBot();
    isMetaAvailable = false;
    await receiveSimultaneousFirstMessages(image("first"), image("second"));

    isMetaAvailable = true;
    await receiveMessages(text("Hello?"));
    expect(sentTexts).toEqual(["Welcome"]);
  }, 15_000);

  it("answers once with every image sent in parallel during a conversation", async () => {
    await createBot({
      type: "text input",
      options: { attachments: { isEnabled: true } },
    });
    await receiveMessages(text("Hi"));
    await receiveMessages(image("first"), image("second"));

    expect(sentTexts).toEqual(["Welcome", "Got your answer"]);
    const answers = await prisma.answerV2.findMany({
      where: { result: { typebotId: id } },
      select: { attachedFileUrls: true },
    });
    expect(answers).toHaveLength(1);
    expect(answers[0].attachedFileUrls).toHaveLength(2);
  }, 15_000);

  it("answers once when two texts arrive at the same time during a conversation", async () => {
    await createBot();
    await receiveMessages(text("Hi"));
    await receiveSimultaneousAnswers(text("Jane"), text("Doe"));

    expect(sentTexts).toEqual(["Welcome", "Got your answer"]);
    expect(
      await prisma.answerV2.count({ where: { result: { typebotId: id } } }),
    ).toBe(1);
  });

  it("ignores a text that read the session before another one was answered", async () => {
    await createBot();
    await receiveMessages(text("Hi"));
    const { promise: firstAnswered, resolve } = Promise.withResolvers<void>();
    const { promise: lateReading, resolve: lateRead } =
      Promise.withResolvers<void>();
    const claimTurn = prisma.chatSession.updateMany;
    vi.spyOn(prisma.chatSession, "updateMany").mockImplementationOnce(((
      args: Parameters<typeof claimTurn>[0],
    ) => {
      lateRead();
      return firstAnswered.then(() => claimTurn(args));
    }) as never);
    await receiveMessage(text("Late"));
    await lateReading;
    await receiveMessage(text("Jane"));
    await mocks.backgroundTasks.at(-1);
    resolve();
    await Promise.all(mocks.backgroundTasks);

    expect(sentTexts).toEqual(["Welcome", "Got your answer"]);
  });

  it.each([
    {
      input: "text",
      block: {
        type: "text input",
        options: { attachments: { isEnabled: true } },
      },
    },
    {
      input: "file",
      block: { type: "file input", options: { isMultipleAllowed: true } },
    },
  ])("answers a $input input once with images sent shortly after one another", async ({
    block,
  }) => {
    await createBot(block);
    await receiveMessages(text("Hi"));
    await receiveMessage(image("first"));
    await wait(400);
    await receiveMessages(image("second"));

    expect(sentTexts).toEqual(["Welcome", "Got your answer"]);
    const answers = await prisma.answerV2.findMany({
      where: { result: { typebotId: id } },
    });
    expect(answers).toHaveLength(1);
    const { content, attachedFileUrls } = answers[0];
    for (const fileName of ["first.jpeg", "second.jpeg"])
      expect(JSON.stringify([content, attachedFileUrls])).toContain(fileName);

    expect(
      await prisma.chatSession.findUnique({
        where: { id: sessionId },
        select: { isReplying: true },
      }),
    ).toEqual({ isReplying: false });
  }, 15_000);

  it("does not add an image that lost its turn to a text to the next answer", async () => {
    await createBot({
      type: "text input",
      options: { attachments: { isEnabled: true } },
    });
    await receiveMessages(text("Hi"));
    const { promise: textAnswered, resolve } = Promise.withResolvers<void>();
    const { promise: imageReading, resolve: imageRead } =
      Promise.withResolvers<void>();
    const claimTurn = prisma.chatSession.updateMany;
    vi.spyOn(prisma.chatSession, "updateMany").mockImplementationOnce(((
      args: Parameters<typeof claimTurn>[0],
    ) => {
      imageRead();
      return textAnswered.then(() => claimTurn(args));
    }) as never);
    await receiveMessage(image("lost"));
    await imageReading;
    await receiveMessage(text("Jane"));
    await mocks.backgroundTasks.at(-1);
    resolve();
    await receiveMessages(image("second"));

    const answer = await prisma.answerV2.findFirst({
      where: { result: { typebotId: id }, blockId: "last-input" },
    });
    expect(answer?.attachedFileUrls).toEqual([
      expect.stringContaining("second.jpeg"),
    ]);
  }, 15_000);

  it("does not start the bot again with an image that lost the start long before", async () => {
    await createBot({
      type: "text input",
      options: { attachments: { isEnabled: true } },
    });
    const { promise: botAnswering, resolve: nextImageReceived } =
      Promise.withResolvers<void>();
    const { promise: imageClaiming, resolve: imageClaimed } =
      Promise.withResolvers<void>();
    const claimStart = prisma.chatSession.createMany;
    vi.spyOn(prisma.chatSession, "createMany").mockImplementationOnce(((
      args: Parameters<typeof claimStart>[0],
    ) => {
      imageClaimed();
      return botAnswering.then(() => claimStart(args));
    }) as never);
    await receiveMessage(image("lost"));
    await imageClaiming;
    await receiveMessage(text("Hi"));
    await mocks.backgroundTasks.at(-1);
    await receiveMessage(image("second"));
    await wait(200);
    nextImageReceived();
    await Promise.all(mocks.backgroundTasks);

    expect(sentTexts).toEqual(["Welcome", "Got your answer"]);
    const answer = await prisma.answerV2.findFirst({
      where: { result: { typebotId: id }, blockId: "input" },
    });
    expect(answer?.attachedFileUrls).toEqual([
      expect.stringContaining("second.jpeg"),
    ]);
  }, 15_000);

  it("still answers once when Redis fails", async () => {
    await createBot({
      type: "text input",
      options: { attachments: { isEnabled: true } },
    });
    await receiveMessages(text("Hi"));
    vi.spyOn(mocks.redis, "lrange").mockRejectedValue(new Error("Redis down"));
    await receiveMessages(image("first"), image("second"));
    expect(sentTexts).toEqual(["Welcome", "Got your answer"]);

    await receiveMessages(text("Jane"));
    expect(
      await prisma.answerV2.count({ where: { result: { typebotId: id } } }),
    ).toBe(2);
  }, 15_000);

  it("answers the message that follows a reply that failed", async () => {
    await createBot();
    await receiveMessages(text("Hi"));
    isMetaAvailable = false;
    await receiveMessages(text("Jane"));
    expect(sentTexts).toEqual(["Welcome"]);

    isMetaAvailable = true;
    await receiveMessages(text("Jane again"));
    expect(sentTexts).toEqual(["Welcome", "Got your answer"]);
  });
});
