import { beforeEach, describe, expect, it, mock } from "bun:test";
import { WorkspaceRole } from "@typebot.io/prisma/enum";

const findDeletion = mock();

mock.module("@typebot.io/env", () => ({
  env: { ADMIN_EMAIL: ["admin@example.com"] },
}));
mock.module("@typebot.io/prisma", () => ({
  default: { pendingWorkspaceCleanup: { findUnique: findDeletion } },
}));

const { isReadTypebotDesignForbidden } = await import(
  "./isReadTypebotDesignForbidden"
);
const { isReadTypebotForbidden } = await import("./isReadTypebotForbidden");

const stranger = { id: "stranger-id", email: "stranger@example.com" };
const member = { id: "member-id", email: "member@example.com" };
const collaborator = { id: "collaborator-id", email: "reader@example.com" };
const admin = { id: "admin-id", email: "admin@example.com" };

beforeEach(() => {
  findDeletion.mockReset().mockResolvedValue(null);
});

describe("publicly shared bot", () => {
  it.each([
    ["an anonymous visitor", null],
    ["a user without access", stranger],
  ])("opens its design, and only its design, to %s", async (_, user) => {
    const typebot = createTypebot({ isPubliclyShared: true });

    expect(await isReadTypebotDesignForbidden(typebot, user)).toBe(false);
    expect(await isReadTypebotForbidden(typebot, user)).toBe(true);
  });

  it.each([
    ["an anonymous visitor", null],
    ["a user without access", stranger],
  ])("closes its design to %s once it is deleted", async (_, user) => {
    const typebot = createTypebot({ isPubliclyShared: true, isArchived: true });

    expect(await isReadTypebotDesignForbidden(typebot, user)).toBe(true);
  });

  it("keeps its design open while the workspace is suspended", async () => {
    const typebot = createTypebot({
      isPubliclyShared: true,
      isSuspended: true,
    });

    expect(await isReadTypebotDesignForbidden(typebot, null)).toBe(false);
  });

  it("closes its design once the workspace deletion is accepted", async () => {
    findDeletion.mockResolvedValue({ workspaceId: "workspace-id" });
    const typebot = createTypebot({
      isPubliclyShared: true,
      isSuspended: true,
    });

    expect(await isReadTypebotDesignForbidden(typebot, null)).toBe(true);
  });
});

describe("bot that is not publicly shared", () => {
  it.each([
    ["an anonymous visitor", null],
    ["a user without access", stranger],
  ])("refuses its design to %s", async (_, user) => {
    const typebot = createTypebot({ isPubliclyShared: false });

    expect(await isReadTypebotDesignForbidden(typebot, user)).toBe(true);
  });
});

it.each([
  ["a workspace member", member],
  ["a collaborator", collaborator],
  ["an administrator", admin],
])("opens the design to %s", async (_, user) => {
  for (const isPubliclyShared of [true, false]) {
    const typebot = createTypebot({ isPubliclyShared });

    expect(await isReadTypebotDesignForbidden(typebot, user)).toBe(false);
  }
});

const createTypebot = ({
  isPubliclyShared,
  isSuspended = false,
  isArchived = false,
}: {
  isPubliclyShared: boolean;
  isSuspended?: boolean;
  isArchived?: boolean;
}) => ({
  workspaceId: "workspace-id",
  settings: { publicShare: { isEnabled: isPubliclyShared } },
  isArchived,
  collaborators: [{ userId: collaborator.id }],
  workspace: {
    isSuspended,
    isPastDue: false,
    members: [
      { userId: member.id, role: WorkspaceRole.MEMBER },
      { userId: collaborator.id, role: WorkspaceRole.GUEST },
    ],
  },
});
