import { beforeEach, describe, expect, it, mock } from "bun:test";
import type { NextApiRequest, NextApiResponse } from "next";

type Typebot = ReturnType<typeof createTypebot>;

type AccessSelect = {
  workspace: { select: { members: { where?: { role: { not: string } } } } };
};

const findTypebot = (id: string, select: AccessSelect) => {
  const typebot = typebots[id];
  const refusedRole = select.workspace.select.members.where?.role.not;
  return {
    ...typebot,
    workspace: {
      ...typebot.workspace,
      members: typebot.workspace.members.filter(
        ({ role }) => role !== refusedRole,
      ),
    },
  };
};

let typebots: Record<string, Typebot>;
let results: Record<string, { typebotId: string }>;
let session: object;
let deliveries: { room?: string; sessionId?: string }[];

mock.module("isolated-vm", () => ({
  default: {},
  Isolate: class {},
  Reference: class {},
}));
mock.module("@typebot.io/env", () => ({
  env: {
    NEXT_PUBLIC_PARTYKIT_HOST: "localhost:1999",
    ADMIN_EMAIL: ["admin@example.com"],
  },
}));
mock.module("@typebot.io/prisma", () => ({
  default: {
    typebot: {
      findUnique: async ({
        where,
        select,
      }: {
        where: { id: string };
        select: AccessSelect;
      }) => findTypebot(where.id, select),
    },
    result: {
      findUnique: async ({
        where,
        select,
      }: {
        where: { id: string };
        select: { typebot?: { select: AccessSelect } };
      }) => ({
        lastChatSessionId: "session",
        typebot:
          select.typebot &&
          findTypebot(results[where.id].typebotId, select.typebot.select),
      }),
    },
  },
}));
mock.module("@typebot.io/chat-session/queries/getSession", () => ({
  getSession: async () => session,
}));
mock.module("@typebot.io/whatsapp/resumeWhatsAppFlow", () => ({
  resumeWhatsAppFlow: async ({ sessionId }: { sessionId: string }) => {
    deliveries.push({ sessionId });
  },
}));
mock.module("partysocket", () => ({
  default: {
    fetch: async ({ room }: { room: string }) => {
      deliveries.push({ room });
    },
  },
}));
mock.module("@/helpers/authenticateUser", () => ({
  authenticateUser: async (req: NextApiRequest) =>
    req.headers.authorization
      ? {
          id: req.headers.authorization,
          email: `${req.headers.authorization}@example.com`,
        }
      : undefined,
}));

const { default: handler } = await import(
  "@/pages/api/v1/typebots/[typebotId]/blocks/[blockId]/results/[resultId]/executeWebhook"
);

const createTypebot = (
  workspaceId: string,
  members: { userId: string; role: string }[],
) => ({
  version: "6.1",
  settings: { publicShare: { isEnabled: false } },
  groups: [
    {
      id: "group",
      title: "Webhook",
      graphCoordinates: { x: 0, y: 0 },
      blocks: [
        { id: "webhook", type: "webhook" },
        { id: "other-webhook", type: "webhook" },
      ],
    },
  ],
  whatsAppCredentialsId: "credentials",
  workspace: {
    id: workspaceId,
    isSuspended: false,
    isPastDue: false,
    members,
  },
  collaborators: [] as { userId: string; type: string }[],
});

const createSession = ({
  id,
  queue,
  whatsApp,
}: {
  id: string;
  queue: { typebotId: string; resultId: string }[];
  whatsApp?: object;
}) => ({
  id,
  state: {
    currentBlockId: "webhook",
    whatsApp,
    typebotsQueue: queue.map(({ typebotId, resultId }) => ({
      resultId,
      typebot: { id: typebotId },
    })),
  },
});

const callWebhook = async ({
  user = "owner",
  typebotId = "bot",
  blockId = "webhook",
  resultId = "result",
}: {
  user?: string;
  typebotId?: string;
  blockId?: string;
  resultId?: string;
} = {}) => {
  let status = 0;
  const res = {
    status: (code: number) => {
      status = code;
      return res;
    },
    json: () => res,
    send: () => res,
  };
  await handler(
    {
      method: "POST",
      headers: { authorization: user },
      query: { typebotId, blockId, resultId },
      body: { answer: "yes" },
    } as unknown as NextApiRequest,
    res as unknown as NextApiResponse,
  );
  return { status, deliveries };
};

const whatsApp = { contact: { name: "Jane", phoneNumber: "33612345678" } };

describe.each([
  ["web", undefined, "result", { room: "result/webhooks" }],
  [
    "WhatsApp",
    whatsApp,
    "whatsapp-credentials-123-33612345678",
    { sessionId: "whatsapp-credentials-123-33612345678" },
  ],
])("executeWebhook for a %s conversation", (_, whatsApp, id, delivery) => {
  beforeEach(() => {
    deliveries = [];
    const owner = [{ userId: "owner", role: "ADMIN" }];
    typebots = {
      bot: createTypebot("workspace", owner),
      "same-workspace-bot": createTypebot("workspace", owner),
      "outsider-bot": createTypebot("other-workspace", [
        { userId: "outsider", role: "ADMIN" },
      ]),
    };
    results = { result: { typebotId: "bot" } };
    session = createSession({
      id,
      queue: [{ typebotId: "bot", resultId: "result" }],
      whatsApp,
    });
  });

  it("resumes the bot waiting for this webhook", async () => {
    expect(await callWebhook()).toEqual({
      status: 200,
      deliveries: [delivery],
    });
  });

  it("resumes a linked bot running under its parent's result", async () => {
    session = createSession({
      id,
      queue: [
        { typebotId: "same-workspace-bot", resultId: "result" },
        { typebotId: "bot", resultId: "result" },
      ],
      whatsApp,
    });

    expect(await callWebhook({ typebotId: "same-workspace-bot" })).toEqual({
      status: 200,
      deliveries: [delivery],
    });
  });

  it("resumes a linked bot with its own result through its parent's result", async () => {
    results["linked-result"] = { typebotId: "same-workspace-bot" };
    session = createSession({
      id,
      queue: [
        { typebotId: "same-workspace-bot", resultId: "linked-result" },
        { typebotId: "bot", resultId: "result" },
      ],
      whatsApp,
    });

    expect(await callWebhook({ typebotId: "same-workspace-bot" })).toEqual({
      status: 200,
      deliveries: [delivery],
    });
  });

  it("refuses the result of another bot that the conversation took over", async () => {
    session = createSession({
      id,
      queue: [{ typebotId: "outsider-bot", resultId: "result" }],
      whatsApp,
    });

    expect(
      await callWebhook({ user: "outsider", typebotId: "outsider-bot" }),
    ).toEqual({ status: 404, deliveries: [] });
  });

  it.each([
    [
      "the same workspace",
      { user: "collaborator", typebotId: "same-workspace-bot" },
    ],
    ["another workspace", { user: "outsider", typebotId: "outsider-bot" }],
  ])("refuses the result of a bot from %s", async (_, request) => {
    typebots["same-workspace-bot"].collaborators.push({
      userId: "collaborator",
      type: "WRITE",
    });

    expect(await callWebhook(request)).toEqual({ status: 404, deliveries: [] });
  });

  it.each(["isSuspended", "isPastDue"] as const)(
    "refuses a bot whose workspace %s",
    async (status) => {
      typebots.bot.workspace[status] = true;

      expect(await callWebhook()).toEqual({ status: 404, deliveries: [] });
    },
  );

  it.each(["outsider", "guest", "reader", "admin"])(
    "refuses %s on a publicly shared bot",
    async (user) => {
      typebots.bot.settings.publicShare.isEnabled = true;
      typebots.bot.workspace.members.push({ userId: "guest", role: "GUEST" });
      typebots.bot.collaborators.push({ userId: "reader", type: "READ" });

      expect(await callWebhook({ user })).toEqual({
        status: 404,
        deliveries: [],
      });
    },
  );

  it.each(["WRITE", "FULL_ACCESS"])(
    "lets a %s collaborator resume the bot",
    async (type) => {
      typebots.bot.collaborators.push({ userId: "collaborator", type });

      expect(await callWebhook({ user: "collaborator" })).toEqual({
        status: 200,
        deliveries: [delivery],
      });
    },
  );
});

describe("executeWebhook", () => {
  beforeEach(() => {
    deliveries = [];
    const owner = [{ userId: "owner", role: "ADMIN" }];
    typebots = {
      bot: createTypebot("workspace", owner),
      "same-workspace-bot": createTypebot("workspace", owner),
    };
    results = { result: { typebotId: "bot" } };
  });

  it("reaches a visitor whose reloaded page opened another session", async () => {
    session = createSession({
      id: "newer-session",
      queue: [{ typebotId: "bot", resultId: "result" }],
    });

    expect(await callWebhook({ blockId: "other-webhook" })).toEqual({
      status: 200,
      deliveries: [{ room: "result/webhooks" }],
    });
  });

  it.each([
    ["bot", { typebotId: "same-workspace-bot" }],
    ["block", { blockId: "other-webhook" }],
  ])(
    "refuses a WhatsApp conversation waiting on another %s",
    async (_, request) => {
      session = createSession({
        id: "whatsapp-credentials-123-33612345678",
        queue: [{ typebotId: "bot", resultId: "result" }],
        whatsApp,
      });

      expect(await callWebhook(request)).toEqual({
        status: 400,
        deliveries: [],
      });
    },
  );

  it("refuses the result of an earlier WhatsApp conversation", async () => {
    results["earlier-result"] = { typebotId: "same-workspace-bot" };
    session = createSession({
      id: "whatsapp-credentials-123-33612345678",
      queue: [
        { typebotId: "same-workspace-bot", resultId: "result" },
        { typebotId: "bot", resultId: "result" },
      ],
      whatsApp,
    });

    expect(
      await callWebhook({
        typebotId: "same-workspace-bot",
        resultId: "earlier-result",
      }),
    ).toEqual({ status: 400, deliveries: [] });
  });
});
