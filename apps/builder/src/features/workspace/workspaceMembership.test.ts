import type { NextApiHandler, NextApiRequest, NextApiResponse } from "next";
import { beforeEach, describe, expect, it, vi } from "vitest";

type Membership = { userId: string; workspaceId: string; role: string };
type Share = { userId: string; typebotId: string; type: string };
type Invitation = {
  id: string;
  email: string;
  type: string;
  workspaceId: string;
};

let callerId: string;
let memberships: Membership[];
let shares: Share[];
let invitations: Invitation[];
let onWorkspaceLocked: () => void;

const isAdminOf = (workspaceId: string, userId: string) =>
  memberships.some(
    (membership) =>
      membership.workspaceId === workspaceId &&
      membership.userId === userId &&
      membership.role === "ADMIN",
  );

const lockWorkspace = async () => {
  onWorkspaceLocked();
  return [{ id: "workspace" }];
};

const prisma = {
  $queryRaw: lockWorkspace,
  $transaction: async (
    operations: Promise<unknown>[] | ((tx: unknown) => Promise<unknown>),
  ) =>
    typeof operations === "function"
      ? operations(prisma)
      : Promise.all(operations),
  user: {
    findUnique: async ({ where }: { where: { email: string } }) => ({
      id: where.email.split("@")[0],
      email: where.email,
      name: null,
    }),
  },
  workspace: {
    updateMany: async () => ({ count: (await lockWorkspace()).length }),
    findFirst: async () =>
      isAdminOf("workspace", callerId)
        ? { id: "workspace", name: "Workspace", plan: "UNLIMITED" }
        : null,
  },
  workspaceInvitation: {
    count: async () => 0,
    updateMany: async ({
      where,
      data,
    }: {
      where: { id: string };
      data: Partial<Invitation>;
    }) => {
      invitations = invitations.map((invitation) =>
        invitation.id === where.id
          ? { ...invitation, ...JSON.parse(JSON.stringify(data)) }
          : invitation,
      );
    },
  },
  typebot: {
    findFirst: async () =>
      isAdminOf("workspace", callerId)
        ? {
            id: "second-bot",
            name: "Second bot",
            workspaceId: "workspace",
            workspace: { name: "Workspace" },
          }
        : null,
  },
  memberInWorkspace: {
    count: async () => 1,
    create: async ({ data }: { data: Membership }) => {
      memberships.push(data);
    },
    createMany: async ({ data }: { data: Membership[] }) => {
      const added = data.filter(
        ({ userId }) =>
          !memberships.some((membership) => membership.userId === userId),
      );
      memberships.push(...added);
      return { count: added.length };
    },
    deleteMany: async ({
      where: { userId, workspace },
    }: {
      where: {
        userId: string;
        workspace: { id: string; members: { some: { userId: string } } };
      };
    }) => {
      if (!isAdminOf(workspace.id, workspace.members.some.userId))
        return { count: 0 };
      memberships = memberships.filter(
        (membership) => membership.userId !== userId,
      );
      return { count: 1 };
    },
  },
  collaboratorsOnTypebots: {
    create: async ({ data }: { data: Share }) => {
      shares.push(data);
    },
    deleteMany: async ({
      where: { userId, typebot },
    }: {
      where: { userId: string; typebot: { workspaceId: string } };
    }) => {
      shares = shares.filter(
        (share) =>
          share.userId !== userId ||
          (share.typebotId === "bot-elsewhere") ===
            (typebot.workspaceId === "workspace"),
      );
    },
  },
};

vi.mock("@typebot.io/prisma", () => ({
  get default() {
    return prisma;
  },
}));
vi.mock("@typebot.io/env", () => ({ env: { NEXT_PUBLIC_E2E_TEST: false } }));
vi.mock("@/features/auth/helpers/getAuthenticatedUser", () => ({
  getAuthenticatedUser: async () => ({
    id: callerId,
    email: `${callerId}@example.com`,
  }),
}));
vi.mock("@typebot.io/emails/transactional/GuestInvitationEmail", () => ({
  sendGuestInvitationEmail: async () => {},
}));
vi.mock(
  "@typebot.io/emails/transactional/WorkspaceMemberInvitationEmail",
  () => ({ sendWorkspaceMemberInvitationEmail: async () => {} }),
);

const { default: memberRoute } = await import(
  "@/pages/api/workspaces/[workspaceId]/members/[id]"
);
const { default: workspaceInvitationsRoute } = await import(
  "@/pages/api/workspaces/[workspaceId]/invitations"
);
const { default: workspaceInvitationRoute } = await import(
  "@/pages/api/workspaces/[workspaceId]/invitations/[id]"
);
const { default: typebotInvitationsRoute } = await import(
  "@/pages/api/typebots/[typebotId]/invitations"
);

const call = async (
  route: NextApiHandler,
  request: Pick<NextApiRequest, "method"> & { query: object; body?: object },
) => {
  let status = 200;
  let body: unknown;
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
  await route(
    request as unknown as NextApiRequest,
    res as unknown as NextApiResponse,
  );
  return { status, body };
};

const getSharedBotIds = (userId: string) =>
  shares
    .filter((share) => share.userId === userId)
    .map(({ typebotId }) => typebotId);

const remove = (id: string) =>
  call(memberRoute, {
    method: "DELETE",
    query: { workspaceId: "workspace", id },
  });

beforeEach(() => {
  callerId = "admin";
  onWorkspaceLocked = () => {};
  invitations = [
    {
      id: "invitation",
      email: "new@example.com",
      type: "GUEST",
      workspaceId: "workspace",
    },
  ];
  memberships = [
    { userId: "admin", workspaceId: "workspace", role: "ADMIN" },
    { userId: "guest", workspaceId: "workspace", role: "GUEST" },
    { userId: "member", workspaceId: "workspace", role: "MEMBER" },
  ];
  shares = [
    { userId: "guest", typebotId: "first-bot", type: "WRITE" },
    { userId: "guest", typebotId: "bot-elsewhere", type: "WRITE" },
    { userId: "member", typebotId: "first-bot", type: "WRITE" },
    { userId: "past-guest", typebotId: "first-bot", type: "WRITE" },
  ];
});

describe("removing someone from a workspace", () => {
  it("ends their shares on its bots only", async () => {
    await remove("guest");

    expect(getSharedBotIds("guest")).toEqual(["bot-elsewhere"]);
    expect(getSharedBotIds("member")).toEqual(["first-bot"]);
  });

  it("changes nothing for a caller who is not an admin", async () => {
    callerId = "member";

    await remove("guest");

    expect(getSharedBotIds("guest")).toEqual(["first-bot", "bot-elsewhere"]);
  });
});

describe("inviting someone back", () => {
  it("to a bot does not restore their earlier shares", async () => {
    await call(typebotInvitationsRoute, {
      method: "POST",
      query: { typebotId: "second-bot" },
      body: { email: "past-guest@example.com", type: "READ" },
    });

    expect(getSharedBotIds("past-guest")).toEqual(["second-bot"]);
  });

  it("to the workspace does not restore their earlier shares", async () => {
    await call(workspaceInvitationsRoute, {
      method: "POST",
      query: { workspaceId: "workspace" },
      body: {
        workspaceId: "workspace",
        email: "past-guest@example.com",
        type: "GUEST",
      },
    });

    expect(getSharedBotIds("past-guest")).toEqual([]);
  });

  it("keeps the shares of a guest who never left", async () => {
    await call(typebotInvitationsRoute, {
      method: "POST",
      query: { typebotId: "second-bot" },
      body: { email: "guest@example.com", type: "READ" },
    });

    expect(getSharedBotIds("guest")).toEqual([
      "first-bot",
      "bot-elsewhere",
      "second-bot",
    ]);
  });
});

describe("an admin removed while their invitation waits for the workspace", () => {
  beforeEach(() => {
    onWorkspaceLocked = () => {
      memberships = memberships.filter(({ userId }) => userId !== "admin");
    };
  });

  it("cannot share a bot", async () => {
    const { status } = await call(typebotInvitationsRoute, {
      method: "POST",
      query: { typebotId: "second-bot" },
      body: { email: "admin@example.com", type: "WRITE" },
    });

    expect(status).toBe(403);
    expect(getSharedBotIds("admin")).toEqual([]);
    expect(isAdminOf("workspace", "admin")).toBe(false);
  });

  it("cannot invite someone to the workspace", async () => {
    const { status } = await call(workspaceInvitationsRoute, {
      method: "POST",
      query: { workspaceId: "workspace" },
      body: {
        workspaceId: "workspace",
        email: "admin@example.com",
        type: "ADMIN",
      },
    });

    expect(status).toBe(403);
    expect(isAdminOf("workspace", "admin")).toBe(false);
  });
});

it("updates the role of a workspace invitation but never its workspace", async () => {
  await call(workspaceInvitationRoute, {
    method: "PATCH",
    query: { workspaceId: "workspace", id: "invitation" },
    body: {
      id: "invitation",
      type: "MEMBER",
      workspaceId: "other-workspace",
    },
  });

  expect(invitations).toEqual([
    {
      id: "invitation",
      email: "new@example.com",
      type: "MEMBER",
      workspaceId: "workspace",
    },
  ]);
});
