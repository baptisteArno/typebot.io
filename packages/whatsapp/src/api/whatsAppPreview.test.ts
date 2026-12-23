import { createHmac } from "node:crypto";
import type {} from "@typebot.io/config/tests/globalSetup";
import prisma from "@typebot.io/prisma";
import { sessionStores } from "@typebot.io/runtime-session-store";
import { afterAll, beforeEach, describe, expect, inject, it, vi } from "vitest";
import { getWhatsAppPreviewSessionId } from "../getWhatsAppPreviewSessionId";
import { handlePreviewWebhookRequest } from "./handlePreviewWebhookRequest";
import {
  handleStartWhatsAppPreview,
  startWhatsAppPreviewInputSchema,
} from "./handleStartWhatsAppPreview";

const mocks = vi.hoisted(() => ({ backgroundTasks: [] as Promise<void>[] }));

vi.mock("@typebot.io/env", () => ({
  env: {
    META_SYSTEM_USER_TOKEN: "system-user-token",
    WHATSAPP_PREVIEW_FROM_PHONE_NUMBER_ID: "preview-phone-number-id",
    WHATSAPP_PREVIEW_APP_SECRET: "app-secret",
    ENCRYPTION_SECRET: "12345678901234567890123456789012",
    WHATSAPP_CLOUD_API_URL: "https://graph.example.com",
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
vi.mock("@sentry/nextjs", () => ({
  setUser: vi.fn(),
  addBreadcrumb: vi.fn(),
  captureException: vi.fn(),
  captureMessage: vi.fn(),
}));
vi.mock("next/server", () => ({
  after: (task: () => Promise<void>) => {
    mocks.backgroundTasks.push(task());
  },
}));

const alice = { id: "wa-preview-alice", email: "wa-alice@example.com" };
const bob = { id: "wa-preview-bob", email: "wa-bob@example.com" };
const phone = "33612345678";
const unusableStartMessageReply =
  "This preview link no longer works. Open your bot in Typebot and start the chat again.";

const sentMessages: { to: string; text: string }[] = [];
let beforeMessageIsSent: (text: string) => Promise<void> | undefined;

const createBot = async (user: typeof alice, name: string) => {
  await prisma.user.create({ data: { ...user, onboardingCategories: [] } });
  await prisma.workspace.create({
    data: {
      id: user.id,
      name,
      members: { create: { userId: user.id, role: "ADMIN" } },
    },
  });
  const textBubble = (id: string, text: string) => ({
    id,
    type: "text",
    content: { richText: [{ type: "p", children: [{ text }] }] },
  });
  const group = (id: string, blocks: object[]) => ({
    id,
    title: id,
    graphCoordinates: { x: 0, y: 0 },
    blocks,
  });
  await prisma.typebot.create({
    data: {
      id: user.id,
      name,
      workspaceId: user.id,
      version: "6.1",
      events: [
        {
          id: "start",
          type: "start",
          graphCoordinates: { x: 0, y: 0 },
          outgoingEdgeId: "start-edge",
        },
      ],
      groups: [
        group("input-only", [
          { id: "first-input", type: "text input", outgoingEdgeId: "edge" },
        ]),
        group("welcome", [
          textBubble("bubble", `${name}: welcome`),
          { id: "welcome-input", type: "text input", outgoingEdgeId: "edge" },
        ]),
        group("answered", [
          textBubble("answered-bubble", `${name}: got your answer`),
          { id: "last-input", type: "text input" },
        ]),
      ],
      edges: [
        {
          id: "start-edge",
          from: { eventId: "start" },
          to: { groupId: "welcome" },
        },
        {
          id: "edge",
          from: { blockId: "welcome-input" },
          to: { groupId: "answered" },
        },
      ],
      variables: [],
      theme: {},
      settings: { typingEmulation: { enabled: false } },
    },
  });
};

const startPreview = async (
  user: typeof alice,
  input: { to?: string; startFrom?: { type: "group"; groupId: string } } = {},
) => {
  const { startUrl } = await handleStartWhatsAppPreview({
    input: startWhatsAppPreviewInputSchema.parse({
      typebotId: user.id,
      ...input,
    }),
    context: { user },
  });
  const url = new URL(startUrl);
  expect(url.origin + url.pathname).toBe("https://wa.me/33700000000");
  return url.searchParams.get("text") ?? "";
};

const receiveMessage = async (from: string, text: string) => {
  const body = JSON.stringify({
    entry: [
      {
        changes: [
          {
            value: {
              metadata: { phone_number_id: "preview-phone-number-id" },
              contacts: [{ profile: { name: "Jane" } }],
              messages: [
                {
                  from,
                  timestamp: String(Math.floor(Date.now() / 1000)),
                  type: "text",
                  text: { body: text },
                },
              ],
            },
          },
        ],
      },
    ],
  });
  await handlePreviewWebhookRequest({
    input: {
      headers: {
        "x-hub-signature-256": `sha256=${createHmac("sha256", "app-secret").update(body).digest("hex")}`,
      },
      body,
    },
  });
  return mocks.backgroundTasks.at(-1);
};

const sentTexts = () => sentMessages.splice(0).map(({ text }) => text);

describe("WhatsApp preview", () => {
  beforeEach(async () => {
    sentMessages.length = 0;
    beforeMessageIsSent = () => undefined;
    vi.stubGlobal(
      "fetch",
      async (...args: ConstructorParameters<typeof Request>) => {
        const request = new Request(...args);
        if (request.method === "GET")
          return Response.json({ display_phone_number: "+33 7 00 00 00 00" });
        const { to, text } = await request.json();
        await beforeMessageIsSent(text.body);
        sentMessages.push({ to, text: text.body });
        return Response.json({});
      },
    );
    const ids = { in: [alice.id, bob.id] };
    await prisma.chatSession.deleteMany({
      where: { id: { startsWith: "wa-preview-" } },
    });
    await prisma.verificationToken.deleteMany({
      where: { identifier: "whatsapp-preview-start" },
    });
    await prisma.workspace.deleteMany({ where: { id: ids } });
    await prisma.user.deleteMany({ where: { id: ids } });
    await createBot(alice, "Alice");
    await createBot(bob, "Bob");
  });

  afterAll(() => prisma.$disconnect());

  it("runs the bot on the phone that sends the start message, and restarts it when sent again", async () => {
    const startMessage = await startPreview(alice);
    expect(sentMessages).toEqual([]);

    await receiveMessage(phone, startMessage);
    expect(sentMessages).toEqual([{ to: phone, text: "Alice: welcome" }]);
    await receiveMessage(phone, "My answer");
    await receiveMessage(phone, startMessage);

    expect(sentTexts()).toEqual([
      "Alice: welcome",
      "Alice: got your answer",
      "Alice: welcome",
    ]);
  });

  it("refuses to start a preview on a phone number the caller typed", async () => {
    await receiveMessage(phone, await startPreview(alice));
    sentTexts();

    await expect(startPreview(bob, { to: phone })).rejects.toMatchObject({
      code: "BAD_REQUEST",
    });
    expect(sentMessages).toEqual([]);

    await receiveMessage(phone, "My answer");
    expect(sentTexts()).toEqual(["Alice: got your answer"]);
  });

  it("keeps the active preview until its phone sends another start message", async () => {
    await receiveMessage(phone, await startPreview(alice));
    const bobStartMessage = await startPreview(bob);
    await receiveMessage("33687654321", bobStartMessage);
    sentTexts();

    await receiveMessage(phone, "My answer");
    expect(sentTexts()).toEqual(["Alice: got your answer"]);

    await prisma.chatSession.update({
      where: { id: getWhatsAppPreviewSessionId(phone) },
      data: { isReplying: true },
    });
    await receiveMessage(phone, bobStartMessage);
    await receiveMessage(phone, "My answer");
    expect(sentTexts()).toEqual(["Bob: welcome", "Bob: got your answer"]);
  });

  it("does not let a slow reply bring back the preview the phone has left", async () => {
    await receiveMessage(phone, await startPreview(alice));
    const { promise: aliceReplySending, resolve: sendAliceReply } =
      Promise.withResolvers<void>();
    const { promise: aliceIsReplying, resolve: aliceStartsReplying } =
      Promise.withResolvers<void>();
    beforeMessageIsSent = (text) => {
      if (text !== "Alice: got your answer") return;
      aliceStartsReplying();
      return aliceReplySending;
    };
    const receivingAnswer = receiveMessage(phone, "My answer");
    await aliceIsReplying;

    await receiveMessage(phone, await startPreview(bob));
    sendAliceReply();
    await receivingAnswer;
    sentTexts();

    await receiveMessage(phone, "My answer");
    expect(sentTexts()).toEqual(["Bob: got your answer"]);
  });

  it("keeps a starting preview running when a slow reply of the previous one ends", async () => {
    await receiveMessage(phone, await startPreview(alice));
    const bobStartMessage = await startPreview(bob);
    const { promise: aliceReplySending, resolve: sendAliceReply } =
      Promise.withResolvers<void>();
    const { promise: aliceIsReplying, resolve: aliceStartsReplying } =
      Promise.withResolvers<void>();
    let runningPreviewsOnceAliceReplied: number | undefined;
    beforeMessageIsSent = async (text) => {
      if (text === "Alice: got your answer") {
        aliceStartsReplying();
        await aliceReplySending;
      }
      if (text === "Bob: welcome") {
        sendAliceReply();
        await receivingAnswer;
        runningPreviewsOnceAliceReplied = sessionStores.size;
      }
    };
    const receivingAnswer = receiveMessage(phone, "My answer");
    await aliceIsReplying;

    await receiveMessage(phone, bobStartMessage);
    expect(runningPreviewsOnceAliceReplied).toBe(1);
  });

  it("drops a message read before the phone switched preview", async () => {
    await receiveMessage(phone, await startPreview(alice));
    const bobStartMessage = await startPreview(bob);
    const { promise: phoneSwitching, resolve: phoneSwitched } =
      Promise.withResolvers<void>();
    const { promise: aliceSessionReading, resolve: aliceSessionRead } =
      Promise.withResolvers<void>();
    const findWorkspace = prisma.workspace.findUnique;
    vi.spyOn(prisma.workspace, "findUnique").mockImplementationOnce(((
      args: Parameters<typeof findWorkspace>[0],
    ) => {
      aliceSessionRead();
      return phoneSwitching.then(() => findWorkspace(args));
    }) as never);
    const receivingAnswer = receiveMessage(phone, "My answer");
    await aliceSessionReading;

    await receiveMessage(phone, bobStartMessage);
    phoneSwitched();
    await receivingAnswer;
    expect(sentTexts()).toEqual(["Alice: welcome", "Bob: welcome"]);

    await receiveMessage(phone, "My answer");
    expect(sentTexts()).toEqual(["Bob: got your answer"]);
  });

  it("ignores a preview created from a phone number alone", async () => {
    await receiveMessage(phone, await startPreview(alice));
    const { state } = await prisma.chatSession.findUniqueOrThrow({
      where: { id: getWhatsAppPreviewSessionId(phone) },
    });
    await prisma.chatSession.deleteMany({
      where: { id: getWhatsAppPreviewSessionId(phone) },
    });
    await prisma.chatSession.create({
      data: { id: `wa-preview-${phone}`, state: state ?? {} },
    });
    sentTexts();

    await receiveMessage(phone, "My answer");
    expect(sentTexts()).toEqual([]);
  });

  it("starts from the chosen group without using the start message as its answer", async () => {
    await receiveMessage(
      phone,
      await startPreview(alice, {
        startFrom: { type: "group", groupId: "input-only" },
      }),
    );
    expect(sentMessages).toEqual([]);

    const session = await prisma.chatSession.findUniqueOrThrow({
      where: { id: getWhatsAppPreviewSessionId(phone) },
    });
    expect(session.state).toMatchObject({ currentBlockId: "first-input" });
  });

  it.each([
    {
      reason: "has expired",
      revoke: () =>
        prisma.verificationToken.updateMany({
          where: { identifier: "whatsapp-preview-start" },
          data: { expires: new Date(Date.now() - 1) },
        }),
    },
    {
      reason: "belongs to a user who lost access to the bot",
      revoke: () =>
        prisma.memberInWorkspace.deleteMany({ where: { userId: bob.id } }),
    },
  ])("keeps the active preview when the start message $reason", async ({
    revoke,
  }) => {
    await receiveMessage(phone, await startPreview(alice));
    const bobStartMessage = await startPreview(bob);
    await revoke();
    sentTexts();

    await receiveMessage(phone, bobStartMessage);
    expect(sentTexts()).toEqual([unusableStartMessageReply]);
    await receiveMessage(phone, "My answer");
    expect(sentTexts()).toEqual(["Alice: got your answer"]);
  });

  it("tells the phone to start again when the chosen group was deleted", async () => {
    const startMessage = await startPreview(alice, {
      startFrom: { type: "group", groupId: "deleted-group" },
    });

    await receiveMessage(phone, startMessage);
    expect(sentTexts()).toEqual([unusableStartMessageReply]);
  });

  it("does not answer a phone that has not started a preview", async () => {
    await receiveMessage(phone, "Hello");
    expect(sentMessages).toEqual([]);
  });

  it("refuses a user who cannot read the bot", async () => {
    await expect(
      handleStartWhatsAppPreview({
        input: { typebotId: alice.id },
        context: { user: bob },
      }),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
  });
});
