import type {} from "@typebot.io/config/tests/globalSetup";
import { encrypt } from "@typebot.io/credentials/encrypt";
import prisma from "@typebot.io/prisma";
import { afterAll, beforeEach, describe, expect, inject, it, vi } from "vitest";
import { handleProductionWebhookRequest } from "./handleProductionWebhookRequest";

const mocks = vi.hoisted(() => ({ backgroundTasks: [] as Promise<void>[] }));

vi.mock("@typebot.io/env", () => ({
  env: {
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

const contact = "33612345678";
const phoneNumberId = "100200300";
const otherPhoneNumberId = "400500600";
const formerSessionId = `wa-${phoneNumberId}-${contact}`;

const workspaceId = "wa-conversations-workspace";
const otherWorkspaceId = "wa-conversations-other-workspace";

const connectionData = {
  "Meta with a provider": (phoneNumberId: string) => ({
    provider: "meta",
    systemUserAccessToken: "token",
    phoneNumberId,
  }),
  "Meta without a provider": (phoneNumberId: string) => ({
    systemUserAccessToken: "token",
    phoneNumberId,
  }),
  "360dialog with a saved number": (phoneNumberId: string) => ({
    provider: "360dialog",
    apiKey: "key",
    dialogPhoneNumberId: phoneNumberId,
  }),
  "360dialog without a saved number": () => ({
    provider: "360dialog",
    apiKey: "key",
  }),
};
const sentTexts: string[] = [];

const createConnectionWithBot = async ({
  id,
  workspaceId,
  data,
}: {
  id: string;
  workspaceId: string;
  data: object;
}) => {
  const { encryptedData, iv } = await encrypt(data);
  await prisma.credentials.create({
    data: {
      id,
      type: "whatsApp",
      name: id,
      workspaceId,
      data: encryptedData,
      iv,
    },
  });
  const textBubble = (blockId: string, text: string) => ({
    id: blockId,
    type: "text",
    content: { richText: [{ type: "p", children: [{ text }] }] },
  });
  const group = (groupId: string, blocks: object[]) => ({
    id: groupId,
    title: groupId,
    graphCoordinates: { x: 0, y: 0 },
    blocks,
  });
  const flow = {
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
      group("welcome", [
        textBubble("welcome-bubble", `${id}: welcome`),
        { id: "welcome-input", type: "text input", outgoingEdgeId: "edge" },
      ]),
      group("answered", [
        textBubble("answered-bubble", `${id}: got your answer`),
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
    settings: {
      typingEmulation: { enabled: false },
      whatsApp: { isEnabled: true },
    },
  };
  await prisma.typebot.create({
    data: {
      ...flow,
      id,
      name: id,
      workspaceId,
      publicId: id,
      whatsAppCredentialsId: id,
      publishedTypebot: { create: flow },
    },
  });
};

const receiveMessage = async ({
  connectionId,
  workspaceId,
  phoneNumberId,
}: {
  connectionId: string;
  workspaceId: string;
  phoneNumberId: string;
}) => {
  await handleProductionWebhookRequest({
    input: {
      params: { workspaceId, credentialsId: connectionId },
      headers: {},
      body: JSON.stringify({
        entry: [
          {
            changes: [
              {
                value: {
                  metadata: { phone_number_id: phoneNumberId },
                  contacts: [{ profile: { name: "Jane" } }],
                  messages: [
                    {
                      from: contact,
                      timestamp: String(Math.floor(Date.now() / 1000)),
                      type: "text",
                      text: { body: "Hello" },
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
  await Promise.all(mocks.backgroundTasks.splice(0));
  return sentTexts.splice(0);
};

const receiveOwnMessage = () =>
  receiveMessage({ connectionId: "own", workspaceId, phoneNumberId });

const receiveForeignMessage = (workspaceId: string) =>
  receiveMessage({ connectionId: "foreign", workspaceId, phoneNumberId });

const moveSessionToFormerId = (updatedAt?: Date) =>
  prisma.chatSession.updateMany({
    where: { id: { endsWith: `-${phoneNumberId}-${contact}` } },
    data: { id: formerSessionId, updatedAt },
  });

describe("WhatsApp production conversations", () => {
  beforeEach(async () => {
    sentTexts.length = 0;
    vi.stubGlobal(
      "fetch",
      async (...args: ConstructorParameters<typeof Request>) => {
        const { text } = await new Request(...args).json();
        sentTexts.push(text.body);
        return Response.json({});
      },
    );
    await prisma.chatSession.deleteMany({
      where: { id: { endsWith: `-${phoneNumberId}-${contact}` } },
    });
    await prisma.workspace.deleteMany({
      where: { id: { in: [workspaceId, otherWorkspaceId] } },
    });
    await prisma.workspace.createMany({
      data: [workspaceId, otherWorkspaceId].map((id) => ({ id, name: id })),
    });
  });

  afterAll(() => prisma.$disconnect());

  describe.each(
    Object.entries(connectionData),
  )("with a %s connection", (_, buildData) => {
    beforeEach(() =>
      createConnectionWithBot({
        id: "own",
        workspaceId,
        data: buildData(phoneNumberId),
      }),
    );

    it("starts the conversation and continues it", async () => {
      expect(await receiveOwnMessage()).toEqual(["own: welcome"]);
      expect(await receiveOwnMessage()).toEqual(["own: got your answer"]);
    });

    it("continues a conversation started under the former session ID", async () => {
      await receiveOwnMessage();
      await moveSessionToFormerId();

      expect(await receiveOwnMessage()).toEqual(["own: got your answer"]);
      expect(
        await prisma.chatSession.count({
          where: { id: { endsWith: `-${phoneNumberId}-${contact}` } },
        }),
      ).toBe(1);
    });
  });

  describe.each([
    ["another workspace", otherWorkspaceId],
    ["the same workspace", workspaceId],
  ])("when a connection in %s receives a message for the number", (_, foreignWorkspaceId) => {
    beforeEach(() =>
      createConnectionWithBot({
        id: "own",
        workspaceId,
        data: connectionData["Meta with a provider"](phoneNumberId),
      }),
    );

    it.each([
      "Meta with a provider",
      "Meta without a provider",
      "360dialog with a saved number",
    ] as const)("ignores it for a %s connection of another number", async (kind) => {
      await createConnectionWithBot({
        id: "foreign",
        workspaceId: foreignWorkspaceId,
        data: connectionData[kind](otherPhoneNumberId),
      });

      expect(await receiveForeignMessage(foreignWorkspaceId)).toEqual([]);
      expect(await receiveOwnMessage()).toEqual(["own: welcome"]);
      expect(await receiveForeignMessage(foreignWorkspaceId)).toEqual([]);
      expect(await receiveOwnMessage()).toEqual(["own: got your answer"]);
    });

    it.each([
      "Meta with a provider",
      "360dialog without a saved number",
    ] as const)("keeps its conversation apart for a %s connection that can receive it", async (kind) => {
      await createConnectionWithBot({
        id: "foreign",
        workspaceId: foreignWorkspaceId,
        data: connectionData[kind](phoneNumberId),
      });

      expect(await receiveForeignMessage(foreignWorkspaceId)).toEqual([
        "foreign: welcome",
      ]);
      expect(await receiveOwnMessage()).toEqual(["own: welcome"]);
      expect(await receiveForeignMessage(foreignWorkspaceId)).toEqual([
        "foreign: got your answer",
      ]);
      expect(await receiveOwnMessage()).toEqual(["own: got your answer"]);
    });
  });

  it("does not continue a conversation of a deleted connection from another workspace", async () => {
    const data = connectionData["Meta with a provider"](phoneNumberId);
    await createConnectionWithBot({ id: "own", workspaceId, data });
    await receiveOwnMessage();
    await prisma.typebot.delete({ where: { id: "own" } });
    await prisma.credentials.delete({ where: { id: "own" } });
    await createConnectionWithBot({
      id: "own",
      workspaceId: otherWorkspaceId,
      data,
    });

    expect(
      await receiveMessage({
        connectionId: "own",
        workspaceId: otherWorkspaceId,
        phoneNumberId,
      }),
    ).toEqual(["own: welcome"]);
  });

  it.each([
    ["another workspace", otherWorkspaceId],
    ["the same workspace", workspaceId],
  ])("does not continue a former session of a connection in %s", async (_, foreignWorkspaceId) => {
    const data = connectionData["360dialog without a saved number"]();
    await createConnectionWithBot({ id: "own", workspaceId, data });
    await createConnectionWithBot({
      id: "foreign",
      workspaceId: foreignWorkspaceId,
      data,
    });
    await receiveOwnMessage();
    await moveSessionToFormerId();

    expect(await receiveForeignMessage(foreignWorkspaceId)).toEqual([
      "foreign: welcome",
    ]);
    expect(await receiveOwnMessage()).toEqual(["own: got your answer"]);
  });

  it("starts a new session once the former one has expired", async () => {
    await createConnectionWithBot({
      id: "own",
      workspaceId,
      data: connectionData["Meta with a provider"](phoneNumberId),
    });
    await receiveOwnMessage();
    await moveSessionToFormerId(new Date(Date.now() - 49 * 60 * 60 * 1000));

    expect(await receiveOwnMessage()).toEqual(["own: welcome"]);
    expect(
      await prisma.chatSession.findUnique({
        where: { id: `whatsapp-own-${phoneNumberId}-${contact}` },
      }),
    ).not.toBeNull();
  });
});
