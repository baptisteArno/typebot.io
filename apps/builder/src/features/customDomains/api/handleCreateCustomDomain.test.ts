import { beforeEach, describe, expect, it, mock } from "bun:test";

const workspaceFindFirst = mock();
const customDomainFindFirst = mock();
const customDomainCreate = mock();
const kyPost = mock();

process.env.SKIP_ENV_CHECK = "true";
process.env.ENCRYPTION_SECRET = "12345678901234567890123456789012";
process.env.NEXTAUTH_URL = "https://app.typebot.io";
process.env.NEXT_PUBLIC_VERCEL_VIEWER_PROJECT_NAME = "viewer-project";
process.env.VERCEL_TEAM_ID = "team-id";
process.env.VERCEL_TOKEN = "vercel-token";

mock.module("@typebot.io/lib/ky", () => ({ ky: { post: kyPost } }));

mock.module("@typebot.io/prisma", () => ({
  default: {
    workspace: { findFirst: workspaceFindFirst },
    customDomain: {
      findFirst: customDomainFindFirst,
      create: customDomainCreate,
    },
  },
}));

mock.module("@typebot.io/telemetry/trackEvents", () => ({
  trackEvents: mock(),
}));

const { createCustomDomainInputSchema, handleCreateCustomDomain } =
  await import("./handleCreateCustomDomain");

const create = (name: string) =>
  handleCreateCustomDomain({
    input: createCustomDomainInputSchema.parse({
      workspaceId: "workspace-id",
      name,
    }),
    context: { user: { id: "user-id" } },
  });

describe("handleCreateCustomDomain", () => {
  beforeEach(() => {
    workspaceFindFirst.mockReset();
    customDomainFindFirst.mockReset();
    customDomainCreate.mockReset();
    kyPost.mockReset();

    workspaceFindFirst.mockResolvedValue({
      members: [{ userId: "user-id", role: "ADMIN" }],
    });
    customDomainFindFirst.mockResolvedValue(null);
    customDomainCreate.mockImplementation(async ({ data }) => data);
    kyPost.mockResolvedValue({});
  });

  it.each([
    "",
    "..",
    "bots",
    "bots.example.com/path",
    "bots.example.com?a=b",
  ])("neither calls Vercel nor stores %j", async (name) => {
    await expect(create(name)).rejects.toMatchObject({
      code: "BAD_REQUEST",
      message: "Invalid domain name. Enter a domain such as bot.example.com",
    });
    expect(kyPost).not.toHaveBeenCalled();
    expect(customDomainCreate).not.toHaveBeenCalled();
  });

  it("refuses a domain already registered with uppercase letters", async () => {
    customDomainFindFirst.mockImplementation(async ({ where }) =>
      where.name.equals === "bots.example.com" &&
      where.name.mode === "insensitive"
        ? { name: "Bots.Example.com", workspaceId: "other-workspace-id" }
        : null,
    );

    await expect(create("bots.example.com")).rejects.toMatchObject({
      code: "CONFLICT",
      message: "Custom domain already registered",
    });
    expect(kyPost).not.toHaveBeenCalled();
    expect(customDomainCreate).not.toHaveBeenCalled();
  });

  it("adds a valid domain in lowercase", async () => {
    await expect(create(" Bots.Example.com ")).resolves.toMatchObject({
      customDomain: { name: "bots.example.com", workspaceId: "workspace-id" },
    });
    expect(kyPost).toHaveBeenCalledWith(
      "https://api.vercel.com/v10/projects/viewer-project/domains?teamId=team-id",
      {
        headers: { authorization: "Bearer vercel-token" },
        json: { name: "bots.example.com" },
      },
    );
  });
});
