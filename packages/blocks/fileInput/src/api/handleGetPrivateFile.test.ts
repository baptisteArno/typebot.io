import { beforeEach, describe, expect, it, mock } from "bun:test";
import { CollaborationType, WorkspaceRole } from "@typebot.io/prisma/enum";

process.env.SKIP_ENV_CHECK = "true";

const findTypebot = mock();
const signFileUrl = mock();

mock.module("@typebot.io/prisma", () => ({
  default: { typebot: { findFirst: findTypebot } },
}));
mock.module("@typebot.io/prisma/hasFileDeletionSchema", () => ({
  hasFileDeletionSchema: async () => true,
}));
mock.module("@typebot.io/lib/s3/getFileTempUrl", () => ({
  getFileTempUrl: signFileUrl,
}));

const { handleGetPrivateFile } = await import("./handleGetPrivateFile");

const user = { id: "user-id", email: "user@example.com" };
const exportPath =
  "tmp/workspaces/workspace-id/typebots/typebot-id/results-exports/typebot-export.csv";

beforeEach(() => {
  findTypebot.mockReset();
  signFileUrl.mockReset().mockResolvedValue("https://s3.example.com/signed");
});

describe("results export of a publicly shared bot", () => {
  it.each([
    ["a user without access", {}],
    [
      "a workspace guest who is not a collaborator",
      { members: [{ userId: user.id, role: WorkspaceRole.GUEST }] },
    ],
    [
      "a collaborator removed from the workspace",
      { collaborators: [{ userId: user.id, type: CollaborationType.WRITE }] },
    ],
  ])("is refused to %s", async (_, access) => {
    findTypebot.mockResolvedValue(publiclySharedTypebot(access));

    await expect(
      handleGetPrivateFile({ input: { rest: exportPath }, context: { user } }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });

    expect(signFileUrl).not.toHaveBeenCalled();
  });

  it.each([
    [
      "a read-only collaborator",
      {
        collaborators: [{ userId: user.id, type: CollaborationType.READ }],
        members: [{ userId: user.id, role: WorkspaceRole.GUEST }],
      },
    ],
    [
      "a workspace member",
      { members: [{ userId: user.id, role: WorkspaceRole.MEMBER }] },
    ],
  ])("is given to %s", async (_, access) => {
    findTypebot.mockResolvedValue(publiclySharedTypebot(access));

    await expect(
      handleGetPrivateFile({ input: { rest: exportPath }, context: { user } }),
    ).resolves.toEqual({
      headers: { location: "https://s3.example.com/signed" },
    });
  });
});

// Carries `settings` whatever the handler selects, so these tests hold even if
// a query starts loading them.
const publiclySharedTypebot = ({
  collaborators = [],
  members = [],
}: {
  collaborators?: { userId: string; type: CollaborationType }[];
  members?: { userId: string; role: WorkspaceRole }[];
}) => ({
  id: "typebot-id",
  workspaceId: "workspace-id",
  settings: { publicShare: { isEnabled: true } },
  resultsExportVersion: null,
  collaborators,
  workspace: {
    id: "workspace-id",
    isSuspended: false,
    isPastDue: false,
    members,
  },
});
