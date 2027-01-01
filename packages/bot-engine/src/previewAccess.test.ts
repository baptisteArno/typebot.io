import { SessionStore } from "@typebot.io/runtime-session-store";
import { beforeEach, expect, it, vi } from "vitest";

const findFirst = vi.fn();
const findUnique = vi.fn();

vi.mock("isolated-vm", () => ({ default: {}, Isolate: class {} }));
vi.mock("@typebot.io/prisma", () => ({
  default: { typebot: { findFirst, findUnique } },
}));

const { startSession } = await import("./startSession");

const readableByUser = {
  OR: [
    {
      workspace: {
        members: { some: { userId: "user", role: { not: "GUEST" } } },
      },
    },
    {
      collaborators: { some: { userId: "user" } },
      workspace: { members: { some: { userId: "user" } } },
    },
  ],
};

const createBot = (id: string, block: Record<string, unknown>) => ({
  id,
  version: "6.1",
  workspaceId: "workspace",
  events: [
    {
      id: "start",
      type: "start",
      graphCoordinates: { x: 0, y: 0 },
      outgoingEdgeId: "edge",
    },
  ],
  groups: [
    {
      id: "group",
      title: "Welcome",
      graphCoordinates: { x: 0, y: 0 },
      blocks: [{ id: "block", ...block }],
    },
  ],
  edges: [{ id: "edge", from: { eventId: "start" }, to: { groupId: "group" } }],
  variables: [],
  settings: {},
  theme: {},
  updatedAt: new Date(),
});

const linkingBot = createBot("bot", {
  type: "Typebot link",
  options: { typebotId: "linked-bot" },
});

const startPreview = (params: { userId?: string; typebot?: unknown }) =>
  startSession({
    version: 2,
    sessionStore: new SessionStore(),
    startParams: {
      type: "preview",
      typebotId: "bot",
      isOnlyRegistering: false,
      isStreamEnabled: false,
      textBubbleContentFormat: "richText",
      ...params,
    },
  });

beforeEach(() => {
  vi.clearAllMocks();
  findFirst.mockResolvedValue(linkingBot);
  findUnique.mockResolvedValue(createBot("linked-bot", { type: "text input" }));
});

it("requires a signed-in user even when the request comes with a bot", async () => {
  await expect(startPreview({ typebot: linkingBot })).rejects.toMatchObject({
    code: "UNAUTHORIZED",
  });
  expect(findUnique).not.toHaveBeenCalled();
});

it("previews the saved bot instead of the one in the request", async () => {
  const { newSessionState } = await startPreview({
    userId: "user",
    typebot: { ...linkingBot, workspaceId: "other-workspace" },
  });

  expect(findFirst.mock.calls[0][0].where).toEqual({
    id: "bot",
    ...readableByUser,
  });
  expect(newSessionState.workspaceId).toBe("workspace");
});

it("loads a linked draft only if the user can read it", async () => {
  const { input } = await startPreview({ userId: "user" });

  expect(input?.type).toBe("text input");
  expect(findUnique.mock.calls[0][0].where).toEqual({
    id: "linked-bot",
    workspaceId: "workspace",
    ...readableByUser,
  });
});
