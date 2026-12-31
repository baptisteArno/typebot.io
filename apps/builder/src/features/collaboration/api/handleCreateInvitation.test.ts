import { beforeEach, describe, expect, it, mock } from "bun:test";
import { CollaborationType, WorkspaceRole } from "@typebot.io/prisma/enum";

const gentleRateLimit = mock();
const dailyGuestInvitationRateLimit = mock();
const typebotFindFirst = mock();
const userFindUnique = mock();
const invitationCreate = mock();
const invitationDeleteMany = mock();
const collaboratorsOnTypebotsCreate = mock();
const memberInWorkspaceCreateMany = mock();
const sendGuestInvitationEmail = mock();

process.env.SKIP_ENV_CHECK = "true";
process.env.ENCRYPTION_SECRET = "12345678901234567890123456789012";
process.env.NEXTAUTH_URL = "https://app.typebot.io";
process.env.NEXT_PUBLIC_VERCEL_VIEWER_PROJECT_NAME = "viewer-project";
process.env.VERCEL_TEAM_ID = "team-id";
process.env.VERCEL_TOKEN = "vercel-token";

mock.module("@typebot.io/auth/lib/gentleRateLimiter", () => ({
  default: { limit: gentleRateLimit },
}));

mock.module("@typebot.io/auth/lib/dailyGuestInvitationRateLimiter", () => ({
  default: { limit: dailyGuestInvitationRateLimit },
}));

mock.module("@typebot.io/emails/transactional/GuestInvitationEmail", () => ({
  sendGuestInvitationEmail,
}));

const tx = {
  $queryRaw: async () => [{ id: "workspace-id" }],
  workspace: { updateMany: async () => ({ count: 1 }) },
  collaboratorsOnTypebots: {
    create: collaboratorsOnTypebotsCreate,
    deleteMany: async () => ({ count: 0 }),
  },
  invitation: {
    create: invitationCreate,
    deleteMany: invitationDeleteMany,
  },
  memberInWorkspace: { createMany: memberInWorkspaceCreateMany },
  typebot: { findFirst: typebotFindFirst },
  user: { findUnique: userFindUnique },
};
mock.module("@typebot.io/prisma", () => ({
  default: {
    ...tx,
    $transaction: (fn: (transaction: typeof tx) => Promise<void>) => fn(tx),
  },
}));

const { handleCreateInvitation } = await import("./handleCreateInvitation");
const { handleDeleteInvitation } = await import("./handleDeleteInvitation");

const createStoredTypebot = ({
  role,
  collaboration,
  isSuspended = false,
}: {
  role?: WorkspaceRole;
  collaboration?: CollaborationType;
  isSuspended?: boolean;
}) => ({
  id: "typebot-id",
  name: "Typebot",
  workspaceId: "workspace-id",
  workspace: {
    isSuspended,
    name: "Workspace",
    members: role ? [{ userId: "user-id", role }] : [],
  },
  collaborators: collaboration
    ? [{ userId: "user-id", type: collaboration }]
    : [],
});

let storedTypebot = createStoredTypebot({ role: WorkspaceRole.ADMIN });

const matchesWhere = (stored: unknown, where: unknown): boolean => {
  if (typeof where !== "object" || where === null) return stored === where;
  return Object.entries(where).every(([key, condition]) => {
    if (condition === undefined) return true;
    if (key === "AND")
      return condition.every((clause: unknown) => matchesWhere(stored, clause));
    if (key === "OR")
      return condition.some((clause: unknown) => matchesWhere(stored, clause));
    if (key === "not") return stored !== condition;
    if (typeof stored !== "object" || stored === null) return false;
    if (key === "some")
      return (
        Array.isArray(stored) &&
        stored.some((item) => matchesWhere(item, condition))
      );
    return matchesWhere(Reflect.get(stored, key), condition);
  });
};

const createInvitation = () =>
  handleCreateInvitation({
    input: {
      typebotId: "typebot-id",
      email: "guest@example.com",
      type: "READ",
    },
    context: {
      user: { id: "user-id", email: "host@example.com" },
    },
  });

describe("handleCreateInvitation", () => {
  beforeEach(() => {
    gentleRateLimit.mockReset();
    dailyGuestInvitationRateLimit.mockReset();
    typebotFindFirst.mockReset();
    userFindUnique.mockReset();
    invitationCreate.mockReset();
    invitationDeleteMany.mockReset();
    collaboratorsOnTypebotsCreate.mockReset();
    memberInWorkspaceCreateMany.mockReset();
    sendGuestInvitationEmail.mockReset();

    gentleRateLimit.mockResolvedValue({ success: true });
    dailyGuestInvitationRateLimit.mockResolvedValue({ success: true });
    storedTypebot = createStoredTypebot({ role: WorkspaceRole.ADMIN });
    typebotFindFirst.mockImplementation(async ({ where }) =>
      matchesWhere(storedTypebot, where) ? storedTypebot : null,
    );
    userFindUnique.mockResolvedValue(null);
    invitationCreate.mockResolvedValue({});
    memberInWorkspaceCreateMany.mockResolvedValue({ count: 1 });
    invitationDeleteMany.mockResolvedValue({ count: 1 });
    sendGuestInvitationEmail.mockResolvedValue(undefined);
  });

  it("rejects suspended workspaces before consuming the daily allowance", async () => {
    storedTypebot = createStoredTypebot({
      role: WorkspaceRole.ADMIN,
      isSuspended: true,
    });

    await expect(createInvitation()).rejects.toBeDefined();

    expect(dailyGuestInvitationRateLimit).not.toHaveBeenCalled();
    expect(invitationCreate).not.toHaveBeenCalled();
    expect(sendGuestInvitationEmail).not.toHaveBeenCalled();
  });

  for (const existingUser of [null, { id: "guest" }]) {
    const invitee = existingUser ? "an existing user" : "a new email";

    for (const role of [WorkspaceRole.GUEST, undefined])
      for (const collaboration of [
        undefined,
        CollaborationType.READ,
        CollaborationType.WRITE,
        CollaborationType.FULL_ACCESS,
      ])
        it(`refuses ${invitee} from a caller with ${role ?? "no"} workspace role and ${collaboration ?? "no"} collaboration`, async () => {
          storedTypebot = createStoredTypebot({ role, collaboration });
          userFindUnique.mockResolvedValue(existingUser);

          await expect(createInvitation()).rejects.toMatchObject({
            code: "FORBIDDEN",
          });

          expect(dailyGuestInvitationRateLimit).not.toHaveBeenCalled();
          expectNoAccessGranted();
        });

    for (const role of [WorkspaceRole.ADMIN, WorkspaceRole.MEMBER])
      it(`lets a workspace ${role} invite ${invitee}`, async () => {
        storedTypebot = createStoredTypebot({ role });
        userFindUnique.mockResolvedValue(existingUser);

        await expect(createInvitation()).resolves.toEqual({
          message: "success",
        });

        if (existingUser) {
          expect(collaboratorsOnTypebotsCreate).toHaveBeenCalledWith({
            data: { type: "READ", typebotId: "typebot-id", userId: "guest" },
          });
          expect(memberInWorkspaceCreateMany).toHaveBeenCalledTimes(1);
          expect(invitationCreate).not.toHaveBeenCalled();
        } else {
          expect(invitationCreate).toHaveBeenCalledWith({
            data: {
              email: "guest@example.com",
              type: "READ",
              typebotId: "typebot-id",
            },
          });
          expect(collaboratorsOnTypebotsCreate).not.toHaveBeenCalled();
        }
        expect(sendGuestInvitationEmail).toHaveBeenCalledTimes(1);
      });

    for (const { change, typebotBeforeWrite } of [
      {
        change: "the caller becomes a guest",
        typebotBeforeWrite: createStoredTypebot({
          role: WorkspaceRole.GUEST,
          collaboration: CollaborationType.WRITE,
        }),
      },
      {
        change: "the caller leaves the workspace",
        typebotBeforeWrite: createStoredTypebot({}),
      },
      {
        change: "the workspace is suspended",
        typebotBeforeWrite: createStoredTypebot({
          role: WorkspaceRole.ADMIN,
          isSuspended: true,
        }),
      },
    ])
      it(`refuses ${invitee} if ${change} before the write`, async () => {
        userFindUnique.mockImplementation(async () => {
          storedTypebot = typebotBeforeWrite;
          return existingUser;
        });

        await expect(createInvitation()).rejects.toMatchObject({
          code: "FORBIDDEN",
        });

        expectNoAccessGranted();
      });
  }

  it("limits guest invitation attempts by workspace", async () => {
    dailyGuestInvitationRateLimit.mockResolvedValue({ success: false });

    await expect(createInvitation()).rejects.toBeDefined();

    expect(dailyGuestInvitationRateLimit).toHaveBeenCalledWith("workspace-id");
    expect(userFindUnique).not.toHaveBeenCalled();
    expect(invitationCreate).not.toHaveBeenCalled();
    expect(sendGuestInvitationEmail).not.toHaveBeenCalled();
  });

  it("does not replenish the daily allowance when an invitation is deleted", async () => {
    dailyGuestInvitationRateLimit
      .mockResolvedValueOnce({ success: true })
      .mockResolvedValueOnce({ success: false });

    await expect(createInvitation()).resolves.toEqual({ message: "success" });

    await handleDeleteInvitation({
      input: { typebotId: "typebot-id", email: "guest@example.com" },
      context: { user: { id: "user-id" } },
    });

    await expect(createInvitation()).rejects.toBeDefined();

    expect(invitationDeleteMany).toHaveBeenCalledTimes(1);
    expect(dailyGuestInvitationRateLimit).toHaveBeenCalledTimes(2);
    expect(invitationCreate).toHaveBeenCalledTimes(1);
    expect(sendGuestInvitationEmail).toHaveBeenCalledTimes(1);
  });
});

const expectNoAccessGranted = () => {
  expect(collaboratorsOnTypebotsCreate).not.toHaveBeenCalled();
  expect(memberInWorkspaceCreateMany).not.toHaveBeenCalled();
  expect(invitationCreate).not.toHaveBeenCalled();
  expect(sendGuestInvitationEmail).not.toHaveBeenCalled();
};
