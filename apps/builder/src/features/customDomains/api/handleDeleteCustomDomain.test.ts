import { beforeEach, describe, expect, it, mock } from "bun:test";
import { Plan } from "@typebot.io/prisma/enum";

const workspaceFindFirst = mock();
const customDomainDeleteMany = mock();
const kyDelete = mock();

process.env.SKIP_ENV_CHECK = "true";
process.env.ENCRYPTION_SECRET = "12345678901234567890123456789012";
process.env.NEXTAUTH_URL = "https://app.typebot.io";
process.env.NEXT_PUBLIC_VERCEL_VIEWER_PROJECT_NAME = "viewer-project";
process.env.VERCEL_TEAM_ID = "team-id";
process.env.VERCEL_TOKEN = "vercel-token";

mock.module("@typebot.io/lib/ky", () => ({
  ky: {
    delete: kyDelete,
  },
}));

mock.module("@typebot.io/prisma", () => ({
  default: {
    workspace: {
      findFirst: workspaceFindFirst,
    },
    customDomain: {
      deleteMany: customDomainDeleteMany,
    },
  },
}));

const { handleDeleteCustomDomain } = await import("./handleDeleteCustomDomain");

describe("handleDeleteCustomDomain", () => {
  beforeEach(() => {
    workspaceFindFirst.mockReset();
    customDomainDeleteMany.mockReset();
    kyDelete.mockReset();

    workspaceFindFirst.mockResolvedValue({
      members: [{ userId: "user-id", role: "ADMIN" }],
      customDomains: [{ name: "owned.example.com" }],
    });
    kyDelete.mockResolvedValue({});
    customDomainDeleteMany.mockResolvedValue({ count: 1 });
  });

  it("does not delete an external domain when it is not owned by the workspace", async () => {
    await expect(
      handleDeleteCustomDomain({
        input: {
          workspaceId: "workspace-id",
          name: "other-workspace.example.com",
        },
        context: {
          user: { id: "user-id" },
        },
      }),
    ).rejects.toMatchObject({
      code: "NOT_FOUND",
      message: "Custom domain not found",
    });

    expect(kyDelete).not.toHaveBeenCalled();
    expect(customDomainDeleteMany).not.toHaveBeenCalled();
  });

  it("deletes an owned external domain and the matching database record", async () => {
    await expect(
      handleDeleteCustomDomain({
        input: {
          workspaceId: "workspace-id",
          name: "owned.example.com",
        },
        context: {
          user: { id: "user-id" },
        },
      }),
    ).resolves.toEqual({ message: "success" });

    expect(kyDelete).toHaveBeenCalledWith(
      "https://api.vercel.com/v9/projects/viewer-project/domains/owned.example.com?teamId=team-id",
      {
        headers: { Authorization: "Bearer vercel-token" },
      },
    );
    expect(customDomainDeleteMany).toHaveBeenCalledWith({
      where: {
        name: "owned.example.com",
        workspaceId: "workspace-id",
      },
    });
  });

  it("deletes a domain of a workspace that is no longer on the Pro plan", async () => {
    workspaceFindFirst.mockResolvedValue({
      plan: Plan.FREE,
      members: [{ userId: "user-id", role: "ADMIN" }],
      customDomains: [{ name: "owned.example.com" }],
    });

    await expect(
      handleDeleteCustomDomain({
        input: { workspaceId: "workspace-id", name: "owned.example.com" },
        context: { user: { id: "user-id" } },
      }),
    ).resolves.toEqual({ message: "success" });
  });

  it("deletes a domain registered with uppercase letters from its listed name", async () => {
    workspaceFindFirst.mockResolvedValue({
      members: [{ userId: "user-id", role: "ADMIN" }],
      customDomains: [{ name: "Owned.Example.com" }],
    });

    await expect(
      handleDeleteCustomDomain({
        input: { workspaceId: "workspace-id", name: "owned.example.com" },
        context: { user: { id: "user-id" } },
      }),
    ).resolves.toEqual({ message: "success" });

    expect(customDomainDeleteMany).toHaveBeenCalledWith({
      where: { name: "Owned.Example.com", workspaceId: "workspace-id" },
    });
  });

  it("does not call Vercel when the stored name is not a domain", async () => {
    workspaceFindFirst.mockResolvedValue({
      members: [{ userId: "user-id", role: "ADMIN" }],
      customDomains: [{ name: ".." }],
    });

    await expect(
      handleDeleteCustomDomain({
        input: { workspaceId: "workspace-id", name: ".." },
        context: { user: { id: "user-id" } },
      }),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });

    expect(kyDelete).not.toHaveBeenCalled();
    expect(customDomainDeleteMany).not.toHaveBeenCalled();
  });
});
