import { beforeEach, describe, expect, it, mock } from "bun:test";
import {
  type CollaborationType,
  Plan,
  WorkspaceRole,
} from "@typebot.io/prisma/enum";

process.env.SKIP_ENV_CHECK = "true";
process.env.ENCRYPTION_SECRET = "12345678901234567890123456789012";
process.env.NEXTAUTH_URL = "https://app.typebot.io";

type Membership = { userId: string; workspaceId: string; role: WorkspaceRole };
type Share = { userId: string; typebotId: string; type: CollaborationType };

const admin = { id: "admin", email: "admin@example.com" };
const workspaceIdByTypebotId = new Map([
  ["first-bot", "workspace"],
  ["second-bot", "workspace"],
  ["bot-elsewhere", "other-workspace"],
]);
let memberships: Membership[];
let shares: Share[];

const isAdminOf = (workspaceId: string, userId: string) =>
  memberships.some(
    (membership) =>
      membership.workspaceId === workspaceId &&
      membership.userId === userId &&
      membership.role === WorkspaceRole.ADMIN,
  );

const deleteFrom = <T>(rows: T[], isDeleted: (row: T) => boolean) => {
  const kept = rows.filter((row) => !isDeleted(row));
  return { kept, count: rows.length - kept.length };
};

const transaction = {
  $queryRaw: async () => [{ id: "workspace" }],
  workspace: {
    updateMany: async () => ({ count: 1 }),
    findFirst: async () => ({
      id: "workspace",
      name: "Workspace",
      plan: Plan.UNLIMITED,
      customSeatsLimit: null,
    }),
  },
  workspaceInvitation: { count: async () => 0 },
  typebot: { findFirst: async () => ({ id: "second-bot" }) },
  memberInWorkspace: {
    count: async () => memberships.length,
    create: async ({ data }: { data: Membership }) => {
      memberships.push(data);
    },
    createMany: async ({ data }: { data: Membership[] }) => {
      const added = data.filter(
        ({ userId, workspaceId }) =>
          !memberships.some(
            (membership) =>
              membership.userId === userId &&
              membership.workspaceId === workspaceId,
          ),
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
      const { kept, count } = deleteFrom(
        memberships,
        (membership) =>
          membership.userId === userId &&
          membership.workspaceId === workspace.id,
      );
      memberships = kept;
      return { count };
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
      const { kept, count } = deleteFrom(
        shares,
        (share) =>
          share.userId === userId &&
          workspaceIdByTypebotId.get(share.typebotId) === typebot.workspaceId,
      );
      shares = kept;
      return { count };
    },
  },
};

mock.module("@typebot.io/prisma", () => ({
  default: {
    ...transaction,
    $transaction: (callback: (tx: typeof transaction) => Promise<unknown>) =>
      callback(transaction),
    user: {
      findUnique: async ({ where }: { where: { email: string } }) => ({
        id: where.email.split("@")[0],
        email: where.email,
        name: null,
      }),
    },
    typebot: {
      findFirst: async () => ({
        id: "second-bot",
        name: "Second bot",
        workspaceId: "workspace",
        workspace: { isSuspended: false, name: "Workspace" },
      }),
    },
  },
}));
mock.module("@typebot.io/auth/lib/gentleRateLimiter", () => ({
  default: undefined,
}));
mock.module("@typebot.io/auth/lib/dailyGuestInvitationRateLimiter", () => ({
  default: undefined,
}));
mock.module("@typebot.io/emails/transactional/GuestInvitationEmail", () => ({
  sendGuestInvitationEmail: async () => {},
}));
mock.module(
  "@typebot.io/emails/transactional/WorkspaceMemberInvitationEmail",
  () => ({ sendWorkspaceMemberInvitationEmail: async () => {} }),
);

const { handleDeleteWorkspaceMember } = await import(
  "./handleDeleteWorkspaceMember"
);
const { handleCreateWorkspaceInvitation } = await import(
  "./handleCreateWorkspaceInvitation"
);
const { handleCreateInvitation } = await import(
  "@/features/collaboration/api/handleCreateInvitation"
);

const remove = (memberId: string, user = admin) =>
  handleDeleteWorkspaceMember({
    input: { workspaceId: "workspace", memberId },
    context: { user },
  });

const getSharedBotIds = (userId: string) =>
  shares
    .filter((share) => share.userId === userId)
    .map(({ typebotId }) => typebotId);

beforeEach(() => {
  memberships = [
    { userId: "admin", workspaceId: "workspace", role: "ADMIN" },
    { userId: "guest", workspaceId: "workspace", role: "GUEST" },
    { userId: "guest", workspaceId: "other-workspace", role: "GUEST" },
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
  for (const memberId of ["guest", "member"])
    it(`ends the shares of a ${memberId} on its bots`, async () => {
      expect(await remove(memberId)).toEqual({ member: { count: 1 } });

      expect(getSharedBotIds(memberId)).not.toContain("first-bot");
    });

  it("keeps their shares in other workspaces and the shares of others", async () => {
    await remove("guest");

    expect(getSharedBotIds("guest")).toEqual(["bot-elsewhere"]);
    expect(getSharedBotIds("member")).toEqual(["first-bot"]);
  });

  it("ends the shares of an admin who leaves", async () => {
    shares.push({ userId: "admin", typebotId: "first-bot", type: "WRITE" });

    await remove("admin");

    expect(getSharedBotIds("admin")).toEqual([]);
  });

  it("changes nothing for a caller who is not an admin", async () => {
    expect(
      await remove("guest", { id: "member", email: "member@example.com" }),
    ).toEqual({ member: { count: 0 } });

    expect(getSharedBotIds("guest")).toEqual(["first-bot", "bot-elsewhere"]);
  });
});

describe("inviting someone back", () => {
  const shareSecondBotWith = (name: string) =>
    handleCreateInvitation({
      input: {
        typebotId: "second-bot",
        email: `${name}@example.com`,
        type: "READ",
      },
      context: { user: admin },
    });

  it("to a bot does not restore their earlier shares", async () => {
    await shareSecondBotWith("past-guest");

    expect(getSharedBotIds("past-guest")).toEqual(["second-bot"]);
  });

  it("to the workspace does not restore their earlier shares", async () => {
    await handleCreateWorkspaceInvitation({
      input: {
        workspaceId: "workspace",
        email: "past-guest@example.com",
        type: WorkspaceRole.GUEST,
      },
      context: { user: admin },
    });

    expect(getSharedBotIds("past-guest")).toEqual([]);
  });

  it("keeps the shares of someone who never left", async () => {
    await shareSecondBotWith("guest");

    expect(getSharedBotIds("guest")).toEqual([
      "first-bot",
      "bot-elsewhere",
      "second-bot",
    ]);
  });
});
