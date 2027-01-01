import { beforeEach, describe, expect, it, mock } from "bun:test";
import type { NextApiHandler, NextApiRequest, NextApiResponse } from "next";

type Members = { some: { userId: string; role?: { not: string } } };
type AccessFilter = {
  id?: string;
  workspace?: { members: Members };
  collaborators?: { some: { userId: string; type?: { not: string } } };
  OR?: AccessFilter[];
};

const groups = [
  {
    id: "group",
    title: "Group",
    graphCoordinates: { x: 0, y: 0 },
    blocks: [
      { id: "request", type: "Webhook", webhookId: "webhook" },
      { id: "wait", type: "webhook" },
    ],
  },
];
const workspace = {
  isSuspended: false,
  isPastDue: false,
  members: [
    { userId: "member", role: "MEMBER" },
    { userId: "read-only guest", role: "GUEST" },
    { userId: "guest with write access", role: "GUEST" },
  ],
};
const typebots = [
  {
    id: "shared-bot",
    name: "Shared bot",
    version: "6.1",
    groups,
    webhooks: [],
    workspace,
    collaborators: [
      { userId: "read-only guest", type: "READ" },
      { userId: "guest with write access", type: "WRITE" },
      { userId: "removed guest", type: "WRITE" },
    ],
  },
  {
    id: "other-bot",
    name: "Other bot",
    version: "6.1",
    groups,
    webhooks: [],
    workspace,
    collaborators: [],
  },
];

const isMatching = (
  typebot: (typeof typebots)[number],
  { id, workspace, collaborators, OR }: AccessFilter,
): boolean =>
  (!id || typebot.id === id) &&
  (!workspace ||
    typebot.workspace.members.some(
      ({ userId, role }) =>
        userId === workspace.members.some.userId &&
        role !== workspace.members.some.role?.not,
    )) &&
  (!collaborators ||
    typebot.collaborators.some(
      ({ userId, type }) =>
        userId === collaborators.some.userId &&
        type !== collaborators.some.type?.not,
    )) &&
  (!OR || OR.some((filter) => isMatching(typebot, filter)));

let userId: string;
let previewOwnerId: string;
let previewedTypebotId: string | undefined;
let deliveries: number;

mock.module("isolated-vm", () => ({ default: {}, Isolate: class {} }));
mock.module("@typebot.io/env", () => ({
  env: { NEXT_PUBLIC_PARTYKIT_HOST: "localhost:1999" },
}));
mock.module("@/helpers/authenticateUser", () => ({
  authenticateUser: async () => ({
    id: userId,
    email: `${userId}@example.com`,
  }),
}));
mock.module("@typebot.io/prisma", () => ({
  default: {
    typebot: {
      findMany: async ({ where }: { where: AccessFilter }) =>
        typebots.filter((typebot) => isMatching(typebot, where)),
      findFirst: async ({ where }: { where: AccessFilter }) =>
        typebots.find((typebot) => isMatching(typebot, where)) ?? null,
      findUnique: async ({ where }: { where: { id: string } }) =>
        typebots.find(({ id }) => id === where.id) ?? null,
    },
    result: {
      findMany: async ({ where }: { where: { typebot: AccessFilter } }) =>
        typebots
          .filter((typebot) => isMatching(typebot, where.typebot))
          .map(({ id }) => ({
            id: `${id}-result`,
            lastChatSessionId: "session",
          })),
    },
  },
}));
mock.module("@typebot.io/chat-session/queries/getSession", () => ({
  getSession: async (id: string) => ({
    id,
    state: {
      whatsApp: {},
      previewUserId: previewOwnerId,
      typebotsQueue: [{ typebot: { id: previewedTypebotId } }],
      currentBlockId: "wait",
    },
  }),
}));
mock.module("@typebot.io/whatsapp/resumeWhatsAppFlow", () => ({
  resumeWhatsAppFlow: async () => {
    deliveries++;
  },
}));
mock.module("partysocket", () => ({
  default: {
    fetch: async () => {
      deliveries++;
    },
  },
}));

const routes = {
  bots: await import("@/pages/api/typebots"),
  results: await import("@/pages/api/typebots/[typebotId]/results"),
  webhookBlocks: await import("@/pages/api/typebots/[typebotId]/webhookBlocks"),
  webhookSteps: await import("@/pages/api/typebots/[typebotId]/webhookSteps"),
  webTest: await import(
    "@/pages/api/v1/typebots/[typebotId]/blocks/[blockId]/web/executeTestWebhook"
  ),
  whatsAppTest: await import(
    "@/pages/api/v1/typebots/[typebotId]/blocks/[blockId]/whatsapp/[phone]/executeTestWebhook"
  ),
};

const call = async (
  route: keyof typeof routes,
  {
    method = "GET",
    typebotId,
    limit = "10",
  }: { method?: string; typebotId?: string; limit?: string } = {},
) => {
  previewedTypebotId ??= typebotId;
  let status = 200;
  let body: any;
  const send = (value: unknown) => {
    body = value;
  };
  const res = {
    status: (code: number) => {
      status = code;
      return res;
    },
    json: send,
    send,
  };
  await (routes[route].default as NextApiHandler)(
    {
      method,
      query: { typebotId, blockId: "wait", phone: "33600000000", limit },
      body: {},
    } as unknown as NextApiRequest,
    res as unknown as NextApiResponse,
  );
  return { status, body };
};

beforeEach(() => {
  deliveries = 0;
  previewedTypebotId = undefined;
});

describe("a WhatsApp preview waiting for a webhook", () => {
  const testWebhook = () =>
    call("whatsAppTest", { method: "POST", typebotId: "shared-bot" });

  beforeEach(() => {
    userId = "member";
    previewOwnerId = "member";
  });

  it("is resumed by the person who started it", async () => {
    expect((await testWebhook()).status).toBe(200);
    expect(deliveries).toBe(1);
  });

  it("is not resumed by someone else", async () => {
    previewOwnerId = "guest with write access";

    expect((await testWebhook()).status).toBe(400);
    expect(deliveries).toBe(0);
  });

  it("is not resumed through another bot", async () => {
    previewedTypebotId = "other-bot";

    expect((await testWebhook()).status).toBe(400);
    expect(deliveries).toBe(0);
  });
});

for (const { user, canEdit, readable, unreadable } of [
  {
    user: "member",
    canEdit: true,
    readable: ["shared-bot", "other-bot"],
    unreadable: [],
  },
  {
    user: "guest with write access",
    canEdit: true,
    readable: ["shared-bot"],
    unreadable: ["other-bot"],
  },
  {
    user: "read-only guest",
    canEdit: false,
    readable: ["shared-bot"],
    unreadable: ["other-bot"],
  },
  {
    user: "removed guest",
    canEdit: false,
    readable: [],
    unreadable: ["shared-bot", "other-bot"],
  },
  {
    user: "stranger",
    canEdit: false,
    readable: [],
    unreadable: ["shared-bot", "other-bot"],
  },
])
  describe(`a ${user} of the workspace`, () => {
    beforeEach(() => {
      userId = user;
      previewOwnerId = user;
    });

    it("lists only the bots they can read", async () => {
      const { body } = await call("bots");

      expect(body.typebots.map(({ id }: { id: string }) => id)).toEqual(
        readable,
      );
    });

    for (const typebotId of readable)
      it(`${canEdit ? "gets" : "doesn't get"} the chat session ID of a result of ${typebotId}`, async () => {
        const { body } = await call("results", { typebotId });
        expect(body.results[0].lastChatSessionId).toBe(
          canEdit ? "session" : null,
        );
      });

    for (const typebotId of readable)
      it(`reads and tests ${typebotId}`, async () => {
        const { body } = await call("results", { typebotId });
        expect(body.results).toMatchObject([{ id: `${typebotId}-result` }]);
        const { body: blocks } = await call("webhookBlocks", { typebotId });
        expect(blocks.blocks).toHaveLength(1);
        const { body: steps } = await call("webhookSteps", { typebotId });
        expect(steps.steps).toHaveLength(1);

        await call("webTest", { method: "POST", typebotId });
        await call("whatsAppTest", { method: "POST", typebotId });
        expect(deliveries).toBe(2);
      });

    for (const typebotId of unreadable)
      it(`neither reads nor tests ${typebotId}`, async () => {
        const { body } = await call("results", { typebotId });
        expect(body.results).toEqual([]);

        for (const route of ["webhookBlocks", "webhookSteps"] as const)
          expect((await call(route, { typebotId })).status).toBe(404);
        for (const route of ["webTest", "whatsAppTest"] as const)
          expect(
            (await call(route, { method: "POST", typebotId })).status,
          ).toBe(404);
        expect(deliveries).toBe(0);
      });
  });

it("asks for a whole number of results", async () => {
  userId = "member";
  expect(
    await call("results", { typebotId: "shared-bot", limit: "many" }),
  ).toEqual({ status: 400, body: { message: "limit must be an integer" } });
});

it("answers a WhatsApp test sent with another method", async () => {
  expect((await call("whatsAppTest")).status).toBe(405);
});
