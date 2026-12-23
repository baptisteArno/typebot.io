import { beforeEach, describe, expect, it, mock } from "bun:test";
import { Plan, WorkspaceRole } from "@typebot.io/prisma/enum";

const workspaceId = "workspace-id";
const admin = { id: "admin", email: "admin@example.com" };
const instanceAdmin = { id: "instance-admin", email: "instance@example.com" };

const roles = new Map<string, WorkspaceRole>();
const pendingInvitations: string[] = [];
const registeredUsers = new Map<string, string>();
let plan: Plan = Plan.FREE;
let customSeatsLimit: number | null = null;
let lockQueue = Promise.resolve();
let onWorkspaceRead = () => {};

// Transactions interleave unless they lock the workspace, as in the database.
const runTransaction = async (
  callback: (transaction: unknown) => Promise<unknown>,
) => {
  let releaseLock = () => {};
  const lock = async () => {
    const previousLock = lockQueue;
    lockQueue = new Promise((resolve) => {
      releaseLock = resolve;
    });
    await previousLock;
  };
  try {
    return await callback({
      $queryRaw: async () => {
        await lock();
        return [{ id: workspaceId }];
      },
      workspace: {
        updateMany: async () => {
          await lock();
          return { count: 1 };
        },
        findFirst: async ({
          where,
        }: {
          where: {
            id: string;
            members?: { some: { userId: string; role: WorkspaceRole } };
          };
        }) => {
          await waitForQuery();
          if (where.id !== workspaceId) return null;
          if (where.members && !hasRole(where.members.some)) return null;
          const workspace = {
            id: workspaceId,
            name: "Workspace",
            plan,
            customSeatsLimit,
            members: [...roles].map(([userId, role]) => ({ userId, role })),
          };
          onWorkspaceRead();
          return workspace;
        },
      },
      memberInWorkspace: {
        count: async ({
          where,
        }: {
          where: { role: { not: WorkspaceRole } };
        }) => {
          await waitForQuery();
          return [...roles.values()].filter((role) => role !== where.role.not)
            .length;
        },
        create: async ({
          data,
        }: {
          data: { userId: string; role: WorkspaceRole };
        }) => {
          await waitForQuery();
          roles.set(data.userId, data.role);
          return data;
        },
        updateMany: async ({
          where,
          data,
        }: {
          where: {
            userId: string;
            workspace: {
              id: string;
              members: { some: { userId: string; role: WorkspaceRole } };
            };
          };
          data: { role: WorkspaceRole };
        }) => {
          await waitForQuery();
          if (
            where.workspace.id !== workspaceId ||
            !hasRole(where.workspace.members.some) ||
            !roles.has(where.userId)
          )
            return { count: 0 };
          roles.set(where.userId, data.role);
          return { count: 1 };
        },
      },
      workspaceInvitation: {
        count: async () => {
          await waitForQuery();
          return pendingInvitations.length;
        },
        create: async ({ data }: { data: { email: string } }) => {
          await waitForQuery();
          pendingInvitations.push(data.email);
          return data;
        },
      },
    });
  } finally {
    releaseLock();
  }
};

const hasRole = ({ userId, role }: { userId: string; role: WorkspaceRole }) =>
  roles.get(userId) === role;

const waitForQuery = () => new Promise((resolve) => setTimeout(resolve, 1));

mock.module("@typebot.io/env", () => ({
  env: {
    ...process.env,
    ADMIN_EMAIL: [instanceAdmin.email],
    NEXTAUTH_URL: "https://app.typebot.io",
  },
}));

mock.module("@typebot.io/auth/lib/gentleRateLimiter", () => ({
  default: undefined,
}));

mock.module(
  "@typebot.io/emails/transactional/WorkspaceMemberInvitationEmail",
  () => ({ sendWorkspaceMemberInvitationEmail: async () => {} }),
);

mock.module("@typebot.io/prisma", () => ({
  default: {
    $transaction: runTransaction,
    user: {
      findUnique: async ({ where }: { where: { email: string } }) => {
        const id = registeredUsers.get(where.email);
        return id ? { id, email: where.email, name: null } : null;
      },
    },
  },
}));

const { handleUpdateWorkspaceMember } = await import(
  "./handleUpdateWorkspaceMember"
);
const { handleCreateWorkspaceInvitation } = await import(
  "./handleCreateWorkspaceInvitation"
);

const updateRole = (
  memberId: string,
  role: WorkspaceRole,
  user: { id: string; email: string } = admin,
) =>
  handleUpdateWorkspaceMember({
    input: { workspaceId, memberId, role },
    context: { user },
  });

const invite = (email: string) =>
  handleCreateWorkspaceInvitation({
    input: { workspaceId, email, type: WorkspaceRole.MEMBER },
    context: { user: admin },
  });

const countOutcomes = async (requests: Promise<unknown>[]) => {
  const results = await Promise.allSettled(requests);
  return {
    accepted: results.filter(({ status }) => status === "fulfilled").length,
    refusals: results.flatMap((result) =>
      result.status === "rejected" ? [result.reason.message] : [],
    ),
  };
};

const countTakenSeats = () =>
  [...roles.values()].filter((role) => role !== WorkspaceRole.GUEST).length +
  pendingInvitations.length;

describe("handleUpdateWorkspaceMember", () => {
  beforeEach(() => {
    roles.clear();
    roles.set(admin.id, WorkspaceRole.ADMIN);
    pendingInvitations.splice(0);
    registeredUsers.clear();
    plan = Plan.FREE;
    customSeatsLimit = null;
    lockQueue = Promise.resolve();
    onWorkspaceRead = () => {};
  });

  for (const role of [WorkspaceRole.MEMBER, WorkspaceRole.ADMIN]) {
    it(`refuses to make a guest ${role} when members take every seat`, async () => {
      roles.set("guest", WorkspaceRole.GUEST);

      await expect(updateRole("guest", role)).rejects.toMatchObject({
        code: "BAD_REQUEST",
        message: expect.stringContaining("Seats limit reached"),
      });
      expect(roles.get("guest")).toBe(WorkspaceRole.GUEST);
    });

    it(`makes a guest ${role} when a seat is available`, async () => {
      plan = Plan.STARTER;
      roles.set("guest", WorkspaceRole.GUEST);

      expect(await updateRole("guest", role)).toEqual({ member: { count: 1 } });
      expect(roles.get("guest")).toBe(role);
    });
  }

  it("refuses a promotion when a pending invitation holds the last seat", async () => {
    plan = Plan.STARTER;
    roles.set("guest", WorkspaceRole.GUEST);
    pendingInvitations.push("invited@example.com");

    await expect(
      updateRole("guest", WorkspaceRole.MEMBER),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(roles.get("guest")).toBe(WorkspaceRole.GUEST);
  });

  it("promotes guests without a limit on an unlimited plan", async () => {
    plan = Plan.UNLIMITED;
    roles.set("first", WorkspaceRole.GUEST);
    roles.set("second", WorkspaceRole.GUEST);

    await updateRole("first", WorkspaceRole.MEMBER);
    await updateRole("second", WorkspaceRole.ADMIN);

    expect(countTakenSeats()).toBe(3);
  });

  it("keeps role changes that take no seat working above the limit", async () => {
    roles.set("second-admin", WorkspaceRole.ADMIN);
    roles.set("member", WorkspaceRole.MEMBER);
    roles.set("leaving", WorkspaceRole.MEMBER);
    roles.set("guest", WorkspaceRole.GUEST);

    await updateRole("second-admin", WorkspaceRole.MEMBER);
    await updateRole("member", WorkspaceRole.ADMIN);
    await updateRole("leaving", WorkspaceRole.GUEST);
    await updateRole("guest", WorkspaceRole.GUEST);

    expect(Object.fromEntries(roles)).toEqual({
      admin: WorkspaceRole.ADMIN,
      "second-admin": WorkspaceRole.MEMBER,
      member: WorkspaceRole.ADMIN,
      leaving: WorkspaceRole.GUEST,
      guest: WorkspaceRole.GUEST,
    });
  });

  it("gives the last seat to one of two simultaneous promotions", async () => {
    customSeatsLimit = 2;
    roles.set("first", WorkspaceRole.GUEST);
    roles.set("second", WorkspaceRole.GUEST);

    const { accepted, refusals } = await countOutcomes([
      updateRole("first", WorkspaceRole.MEMBER),
      updateRole("second", WorkspaceRole.ADMIN),
    ]);

    expect(accepted).toBe(1);
    expect(refusals).toEqual([expect.stringContaining("Seats limit reached")]);
    expect(countTakenSeats()).toBe(2);
  });

  for (const invitee of ["registered", "unregistered"]) {
    it(`gives the last seat to either a promotion or the invitation of a ${invitee} user`, async () => {
      customSeatsLimit = 2;
      roles.set("guest", WorkspaceRole.GUEST);
      if (invitee === "registered")
        registeredUsers.set("invitee@example.com", "invitee");

      const { accepted, refusals } = await countOutcomes([
        updateRole("guest", WorkspaceRole.MEMBER),
        invite("invitee@example.com"),
      ]);

      expect(accepted).toBe(1);
      expect(refusals).toEqual([
        expect.stringContaining("Seats limit reached"),
      ]);
      expect(countTakenSeats()).toBe(2);
    });
  }

  it("takes a single seat when the same guest is promoted twice at once", async () => {
    customSeatsLimit = 2;
    roles.set("guest", WorkspaceRole.GUEST);

    const { accepted } = await countOutcomes([
      updateRole("guest", WorkspaceRole.MEMBER),
      updateRole("guest", WorkspaceRole.MEMBER),
    ]);

    expect(accepted).toBe(2);
    expect(countTakenSeats()).toBe(2);
  });

  it("hides the workspace from a user outside of it", async () => {
    roles.set("member", WorkspaceRole.MEMBER);

    await expect(
      updateRole("member", WorkspaceRole.ADMIN, {
        id: "outsider",
        email: "outsider@example.com",
      }),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(roles.get("member")).toBe(WorkspaceRole.MEMBER);
  });

  for (const [callerRole, code] of [
    [WorkspaceRole.MEMBER, "FORBIDDEN"],
    [WorkspaceRole.GUEST, "NOT_FOUND"],
  ] as const) {
    it(`refuses a role change from a ${callerRole}`, async () => {
      roles.set("caller", callerRole);

      await expect(
        updateRole("caller", WorkspaceRole.ADMIN, {
          id: "caller",
          email: "caller@example.com",
        }),
      ).rejects.toMatchObject({ code });
      expect(roles.get("caller")).toBe(callerRole);
    });
  }

  it("refuses a role change from an instance admin outside of the workspace", async () => {
    roles.set("member", WorkspaceRole.MEMBER);

    await expect(
      updateRole("member", WorkspaceRole.ADMIN, instanceAdmin),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(roles.get("member")).toBe(WorkspaceRole.MEMBER);
  });

  it("refuses an admin demoted while waiting for the lock", async () => {
    roles.set("member", WorkspaceRole.MEMBER);
    lockQueue = lockQueue.then(() => {
      roles.set(admin.id, WorkspaceRole.MEMBER);
    });

    await expect(
      updateRole("member", WorkspaceRole.ADMIN),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(roles.get("member")).toBe(WorkspaceRole.MEMBER);
  });

  it("changes nothing when the admin is removed before the role is written", async () => {
    roles.set("member", WorkspaceRole.MEMBER);
    onWorkspaceRead = () => {
      roles.delete(admin.id);
    };

    expect(await updateRole("member", WorkspaceRole.ADMIN)).toEqual({
      member: { count: 0 },
    });
    expect(roles.get("member")).toBe(WorkspaceRole.MEMBER);
  });

  it("reports a target who is not in the workspace", async () => {
    await expect(
      updateRole("unknown", WorkspaceRole.MEMBER),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
  });
});
