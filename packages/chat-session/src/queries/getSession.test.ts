import { expect, it, mock } from "bun:test";

const findSession = mock();
const findBot = mock();
const countReadableBots = mock();
const findWorkspace = mock().mockResolvedValue({ isSuspended: false });
mock.module("@typebot.io/prisma", () => ({
  default: {
    chatSession: { findUnique: findSession },
    typebot: { findFirst: findBot, count: countReadableBots },
    workspace: { findUnique: findWorkspace },
  },
}));
mock.module("@sentry/nextjs", () => ({ setUser: mock() }));
const { getSession } = await import("./getSession");
const { isReadableBy } = await import(
  "@typebot.io/typebot/helpers/isReadableBy"
);

const typebot = {
  id: "bot",
  version: "6.1",
  groups: [],
  events: [{ id: "start", type: "start", graphCoordinates: { x: 0, y: 0 } }],
  edges: [],
  variables: [],
};
const typebotsQueue = [{ typebot, answers: [], resultId: "result" }];

it("recovers the workspace for v1 and v2 sessions only from the active bot", async () => {
  for (const state of [
    {
      typebot,
      currentTypebotId: typebot.id,
      linkedTypebots: { queue: [], typebots: [] },
      result: { id: "result", variables: [], answers: [] },
    },
    { version: "2", typebotsQueue },
  ]) {
    findSession.mockResolvedValue({ state });
    findBot.mockResolvedValueOnce({ id: typebot.id, workspaceId: "workspace" });
    expect((await getSession("session"))?.state?.workspaceId).toBe("workspace");
    expect(findBot).toHaveBeenCalledWith({
      where: { id: typebot.id, isArchived: { not: true } },
      select: { id: true, workspaceId: true },
    });
    findBot.mockResolvedValueOnce(null);
    expect(await getSession("session")).toBeNull();
    findBot.mockResolvedValueOnce({ id: "different", workspaceId: "other" });
    expect(await getSession("session")).toBeNull();
  }
});

it("keeps the original workspace of a v3 session", async () => {
  findBot.mockClear();
  findSession.mockResolvedValueOnce({
    state: { version: "3", typebotsQueue, workspaceId: "original" },
  });
  expect((await getSession("session"))?.state?.workspaceId).toBe("original");
  expect(findBot).not.toHaveBeenCalled();
});

it("checks the active v1 linked bot before reusing a merged session", async () => {
  const state = {
    typebot,
    currentTypebotId: "linked",
    linkedTypebots: { typebots: [{ ...typebot, id: "linked" }], queue: [] },
    result: { id: "result", variables: [], answers: [] },
  };
  findSession.mockResolvedValue({ state });
  for (const workspaceId of ["same", "other", undefined]) {
    findBot.mockResolvedValueOnce({ id: typebot.id, workspaceId: "same" });
    findBot.mockResolvedValueOnce(
      workspaceId ? { id: "linked", workspaceId } : null,
    );
    const session = await getSession("session");
    expect(findBot).toHaveBeenLastCalledWith({
      where: { id: "linked", workspaceId: "same", isArchived: { not: true } },
      select: { id: true, workspaceId: true },
    });
    if (workspaceId === "same")
      expect(session?.state?.workspaceId).toBe("same");
    else expect(session).toBeNull();
  }
});

it("cannot resume a live chat once its workspace is suspended or deleted", async () => {
  findSession.mockResolvedValue({
    state: {
      version: "3",
      typebotsQueue,
      workspaceId: "original",
    },
  });
  findWorkspace.mockResolvedValueOnce({ isSuspended: false });
  expect((await getSession("session"))?.state?.workspaceId).toBe("original");
  findWorkspace.mockResolvedValueOnce({ isSuspended: true });
  expect(await getSession("session")).toBeNull();
  findWorkspace.mockResolvedValueOnce(null);
  expect(await getSession("session")).toBeNull();
});

it("stops a Builder preview at revocation without blocking template previews", async () => {
  const state = {
    version: "3",
    typebotsQueue: [{ typebot, answers: [] }],
    workspaceId: "original",
  };
  findSession.mockResolvedValue({
    state: { ...state, previewUserId: "former-member" },
  });
  countReadableBots.mockResolvedValueOnce(1);
  findWorkspace.mockResolvedValueOnce({ isSuspended: false });
  expect((await getSession("session"))?.state?.previewUserId).toBe(
    "former-member",
  );
  findWorkspace.mockResolvedValueOnce({ isSuspended: true });
  expect(await getSession("session")).toBeNull();
  findWorkspace.mockResolvedValueOnce(null);
  expect(await getSession("session")).toBeNull();
  findSession.mockResolvedValue({
    state: { ...state, isTemplatePreview: true },
  });
  findWorkspace.mockResolvedValue(null);
  expect((await getSession("session"))?.state?.isTemplatePreview).toBe(true);
});

it("cannot continue a preview saved without the person who started it", async () => {
  findWorkspace.mockResolvedValueOnce({ isSuspended: false });
  findSession.mockResolvedValue({
    state: {
      version: "3",
      workspaceId: "original",
      typebotsQueue: [{ typebot, answers: [] }],
    },
  });
  expect(await getSession("session")).toBeNull();
});

it("stops a preview once the person who started it can't read one of its bots anymore", async () => {
  findWorkspace.mockResolvedValue({ isSuspended: false });
  findSession.mockResolvedValue({
    state: {
      version: "3",
      typebotsQueue: [
        { typebot: { ...typebot, id: "linked" }, answers: [] },
        { typebot, answers: [] },
      ],
      workspaceId: "original",
      previewUserId: "user",
    },
  });
  countReadableBots.mockResolvedValueOnce(2);
  expect((await getSession("session"))?.state?.previewUserId).toBe("user");
  expect(countReadableBots).toHaveBeenLastCalledWith({
    where: { id: { in: ["linked", typebot.id] }, ...isReadableBy("user") },
  });
  countReadableBots.mockResolvedValueOnce(1);
  expect(await getSession("session")).toBeNull();
});
