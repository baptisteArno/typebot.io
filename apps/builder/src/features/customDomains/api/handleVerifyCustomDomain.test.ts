import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  mock,
} from "bun:test";
import { Plan } from "@typebot.io/prisma/enum";

const workspaceFindFirst = mock();
const fetchMock = mock();
const originalFetch = globalThis.fetch;

process.env.SKIP_ENV_CHECK = "true";
process.env.ENCRYPTION_SECRET = "12345678901234567890123456789012";
process.env.NEXTAUTH_URL = "https://app.typebot.io";
process.env.NEXT_PUBLIC_VERCEL_VIEWER_PROJECT_NAME = "viewer-project";
process.env.VERCEL_TEAM_ID = "team-id";
process.env.VERCEL_TOKEN = "vercel-token";

mock.module("@typebot.io/prisma", () => ({
  default: { workspace: { findFirst: workspaceFindFirst } },
}));

const { handleVerifyCustomDomain } = await import("./handleVerifyCustomDomain");

const verify = (name: string, userId = "user-id") =>
  handleVerifyCustomDomain({
    input: { workspaceId: "workspace-id", name },
    context: { user: { id: userId } },
  });

const mockVercelResponses = ({
  domain,
  config = { misconfigured: false },
  verification = { verified: false },
}: {
  domain: object;
  config?: object;
  verification?: object;
}) =>
  fetchMock.mockImplementation(async (url: string) => {
    if (url.includes("/config?")) return Response.json(config);
    if (url.includes("/verify?")) return Response.json(verification);
    return Response.json(domain);
  });

const getVercelCalls = () =>
  fetchMock.mock.calls.map(([url, init]) => `${init.method} ${url}`);

describe("handleVerifyCustomDomain", () => {
  beforeAll(() => {
    globalThis.fetch = Object.assign(fetchMock, {
      preconnect: originalFetch.preconnect,
    });
  });

  afterAll(() => {
    globalThis.fetch = originalFetch;
  });

  beforeEach(() => {
    workspaceFindFirst.mockReset();
    fetchMock.mockReset();

    workspaceFindFirst.mockResolvedValue({
      members: [
        { userId: "user-id", role: "ADMIN" },
        { userId: "guest-id", role: "GUEST" },
      ],
      customDomains: [{ name: "owned.example.com" }],
    });
    mockVercelResponses({
      domain: { name: "owned.example.com", verified: true },
    });
  });

  it.each([
    "other-workspace.example.com",
    "example.com",
    "owned.example.com/other",
    "",
  ])("does not call Vercel for %j, which the workspace does not own", async (name) => {
    await expect(verify(name)).rejects.toMatchObject({
      code: "NOT_FOUND",
      message: "Custom domain not found",
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each([
    "guest-id",
    "stranger-id",
  ])("does not call Vercel for %s, who cannot write to the workspace", async (userId) => {
    await expect(verify("owned.example.com", userId)).rejects.toMatchObject({
      code: "NOT_FOUND",
      message: "Workspace not found",
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("returns the status of a domain of the workspace", async () => {
    await expect(verify("owned.example.com")).resolves.toMatchObject({
      status: "Valid Configuration",
      domainJson: { name: "owned.example.com", verified: true },
    });
    expect(getVercelCalls()).toEqual([
      "GET https://api.vercel.com/v9/projects/viewer-project/domains/owned.example.com?teamId=team-id",
      "GET https://api.vercel.com/v6/domains/owned.example.com/config?teamId=team-id",
    ]);
  });

  it("verifies a domain of a workspace that is no longer on the Pro plan", async () => {
    workspaceFindFirst.mockResolvedValue({
      plan: Plan.FREE,
      members: [{ userId: "user-id", role: "ADMIN" }],
      customDomains: [{ name: "owned.example.com" }],
    });

    await expect(verify("owned.example.com")).resolves.toMatchObject({
      status: "Valid Configuration",
    });
  });

  it("verifies a pending domain of the workspace", async () => {
    mockVercelResponses({
      domain: { name: "owned.example.com", verified: false },
      verification: { verified: true },
    });

    await expect(verify("owned.example.com")).resolves.toMatchObject({
      status: "Valid Configuration",
    });
    expect(getVercelCalls()).toContain(
      "POST https://api.vercel.com/v9/projects/viewer-project/domains/owned.example.com/verify?teamId=team-id",
    );
  });

  it("finds a domain registered with uppercase letters from its listed name", async () => {
    workspaceFindFirst.mockResolvedValue({
      members: [{ userId: "user-id", role: "ADMIN" }],
      customDomains: [{ name: "Owned.Example.com" }],
    });

    await expect(verify("owned.example.com")).resolves.toMatchObject({
      status: "Valid Configuration",
    });
  });

  it("keeps a stored name with reserved characters in its path segment", async () => {
    workspaceFindFirst.mockResolvedValue({
      members: [{ userId: "user-id", role: "ADMIN" }],
      customDomains: [{ name: "a/b?c" }],
    });

    await verify("a/b?c");

    expect(getVercelCalls()).toEqual([
      "GET https://api.vercel.com/v9/projects/viewer-project/domains/a%2Fb%3Fc?teamId=team-id",
      "GET https://api.vercel.com/v6/domains/a%2Fb%3Fc/config?teamId=team-id",
    ]);
  });
});
