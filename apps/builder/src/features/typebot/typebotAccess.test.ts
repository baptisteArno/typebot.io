import type { NextApiHandler, NextApiRequest, NextApiResponse } from "next";
import { beforeEach, describe, expect, it, vi } from "vitest";

type Typebot = ReturnType<typeof createTypebot>;

let typebots: Typebot[];
const sendRequest = vi.fn();
const downloadMedia = vi.fn();
const user = { id: "user", email: "user@example.com" };

const matchesWhere = (stored: unknown, where: unknown): boolean => {
  if (typeof where !== "object" || where === null) return stored === where;
  return Object.entries(where).every(([key, condition]) => {
    if (key === "OR")
      return condition.some((clause: unknown) => matchesWhere(stored, clause));
    if (key === "not") return stored !== condition;
    if (key === "in") return condition.includes(stored);
    if (key === "some")
      return (
        Array.isArray(stored) &&
        stored.some((item) => matchesWhere(item, condition))
      );
    if (typeof stored !== "object" || stored === null) return false;
    return matchesWhere(Reflect.get(stored, key), condition);
  });
};

const createTypebot = (
  id: string,
  access: { role?: string; collaboration?: string },
  blocks: object[] = [],
) => ({
  id,
  name: id,
  version: "6.1",
  createdAt: new Date(),
  isArchived: false,
  workspaceId: `${id}-workspace`,
  whatsAppCredentialsId: "credentials",
  groups: [
    { id: "group", title: "Group", graphCoordinates: { x: 0, y: 0 }, blocks },
  ],
  events: [],
  edges: [],
  variables: [],
  webhooks: [],
  collaborators: access.collaboration
    ? [{ userId: user.id, type: access.collaboration }]
    : [],
  workspace: {
    isSuspended: false,
    isPastDue: false,
    credentials: [{ id: "credentials", data: "", iv: "" }],
    members: access.role ? [{ userId: user.id, role: access.role }] : [],
  },
});

const findTypebot = async ({ where }: { where: object }) =>
  typebots.find((typebot) => matchesWhere(typebot, where)) ?? null;

vi.mock("isolated-vm", () => ({ default: {}, Isolate: class {} }));
vi.mock("@sentry/nextjs", () => ({
  setUser: () => {},
  trpcMiddleware: () => (opts: { next: () => unknown }) => opts.next(),
}));
vi.mock("@typebot.io/env", () => ({
  env: { META_SYSTEM_USER_TOKEN: "token", NEXT_PUBLIC_E2E_TEST: false },
}));
vi.mock("@typebot.io/prisma", () => ({
  default: {
    typebot: {
      findFirst: findTypebot,
      findUnique: findTypebot,
      findMany: async ({ where }: { where: object }) =>
        typebots.filter((typebot) => matchesWhere(typebot, where)),
    },
    log: {
      findMany: async ({ where }: { where: object }) =>
        [
          {
            id: "log",
            createdAt: new Date(),
            resultId: "former-result",
            status: "info",
            description: "Private log",
            details: null,
            context: null,
            result: { id: "former-result", typebotId: "former-bot" },
          },
        ]
          .filter((log) => matchesWhere(log, where))
          .map(({ result: _, ...log }) => log),
    },
  },
}));
vi.mock("@/features/auth/helpers/getAuthenticatedUser", () => ({
  getAuthenticatedUser: async () => user,
}));
vi.mock("@typebot.io/credentials/decrypt", () => ({
  decrypt: async () => ({}),
}));
vi.mock("@typebot.io/whatsapp/downloadMedia", () => ({ downloadMedia }));
vi.mock(
  "@typebot.io/bot-engine/blocks/integrations/httpRequest/executeHttpRequestBlock",
  () => ({
    executeHttpRequest: sendRequest,
    parseHttpRequestAttributes: async () => ({}),
  }),
);

const { router } = await import("@/helpers/server/trpc");
const { getResultLogs } = await import("@/features/results/api/getResultLogs");
const { getLinkedTypebots } = await import(
  "@/features/blocks/logic/typebotLink/api/getLinkedTypebots"
);
const { default: testHttpRequest } = await import(
  "@/pages/api/typebots/[typebotId]/blocks/[blockId]/testHttpRequest"
);
const { default: media } = await import(
  "@/pages/api/typebots/[typebotId]/whatsapp/media/[mediaId]"
);
const { default: previewMedia } = await import(
  "@/pages/api/typebots/[typebotId]/whatsapp/media/preview/[mediaId]"
);

const api = router({ getResultLogs, getLinkedTypebots }).createCaller({
  user,
} as never);

const call = async (route: NextApiHandler, method: string) => {
  let status = 200;
  const res = {
    status: (code: number) => {
      status = code;
      return res;
    },
    setHeader: () => res,
    json: () => res,
    send: () => res,
  };
  await route(
    {
      method,
      query: { typebotId: "former-bot", blockId: "http", mediaId: "1.png" },
      body: { variables: [] },
    } as unknown as NextApiRequest,
    res as unknown as NextApiResponse,
  );
  return status;
};

const httpBlock = {
  id: "http",
  type: "Webhook",
  options: { webhook: { url: "https://example.com" } },
};

beforeEach(() => {
  sendRequest.mockReset().mockResolvedValue({ response: {}, logs: [] });
  downloadMedia
    .mockReset()
    .mockResolvedValue({ file: Buffer.from(""), mimeType: "image/png" });
});

describe.each([
  ["a collaborator removed from the workspace", { collaboration: "WRITE" }],
  ["a guest the bot is not shared with", { role: "GUEST" }],
])("%s", (_, access) => {
  beforeEach(() => {
    typebots = [
      createTypebot("own-bot", { role: "ADMIN" }, [
        {
          id: "link",
          type: "Typebot link",
          options: { typebotId: "former-bot" },
        },
      ]),
      createTypebot("former-bot", access, [httpBlock]),
    ];
  });

  it("does not read the bot by linking it from their own", async () => {
    expect(await api.getLinkedTypebots({ typebotId: "own-bot" })).toEqual({
      typebots: [],
    });
  });

  it("does not read the logs of its results through their own bot", async () => {
    expect(
      await api.getResultLogs({
        typebotId: "own-bot",
        resultId: "former-result",
      }),
    ).toEqual({ logs: [] });
  });

  it("does not test its HTTP requests", async () => {
    expect(await call(testHttpRequest, "POST")).toBe(404);
    expect(sendRequest).not.toHaveBeenCalled();
  });

  it("does not download its WhatsApp media", async () => {
    expect(await call(media, "GET")).toBe(404);
    expect(await call(previewMedia, "GET")).toBe(404);
    expect(downloadMedia).not.toHaveBeenCalled();
  });
});

describe("a guest who can edit the bot", () => {
  beforeEach(() => {
    const access = { role: "GUEST", collaboration: "WRITE" };
    typebots = [
      createTypebot("own-bot", { role: "ADMIN" }, [
        {
          id: "link",
          type: "Typebot link",
          options: { typebotId: "former-bot" },
        },
      ]),
      createTypebot("former-bot", access, [httpBlock]),
    ];
  });

  it("reads it from a bot that links it", async () => {
    const { typebots } = await api.getLinkedTypebots({ typebotId: "own-bot" });

    expect(typebots.map(({ name }) => name)).toEqual(["former-bot"]);
  });

  it("reads the logs of its results", async () => {
    const { logs } = await api.getResultLogs({
      typebotId: "former-bot",
      resultId: "former-result",
    });

    expect(logs).toMatchObject([{ description: "Private log" }]);
  });

  it("tests its HTTP requests and downloads its WhatsApp media", async () => {
    expect(await call(testHttpRequest, "POST")).toBe(200);
    expect(await call(media, "GET")).toBe(200);
    expect(await call(previewMedia, "GET")).toBe(200);
  });
});
