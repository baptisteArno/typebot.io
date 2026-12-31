import { beforeEach, describe, expect, it, mock } from "bun:test";
import { CollaborationType, WorkspaceRole } from "@typebot.io/prisma/enum";
import type { Prisma } from "@typebot.io/prisma/types";

process.env.SKIP_ENV_CHECK = "true";
process.env.ENCRYPTION_SECRET = "12345678901234567890123456789012";
process.env.NEXTAUTH_URL = "https://app.typebot.io";

type Access = {
  email?: string;
  role?: WorkspaceRole;
  collaborationType?: CollaborationType;
};
let access: Access;
const sendRequest = mock();

const typebot = {
  version: "6.1",
  workspaceId: "workspace-id",
  webhooks: [],
  variables: [{ id: "order", name: "Order", value: "1" }],
  edges: [],
  groups: [
    {
      id: "group",
      title: "Group",
      graphCoordinates: { x: 0, y: 0 },
      blocks: [
        {
          id: "http",
          type: "Webhook",
          options: {
            webhook: { url: "https://example.com/{{Order}}", method: "POST" },
          },
        },
      ],
    },
  ],
};

const { env } = await import("@typebot.io/env");
mock.module("@typebot.io/env", () => ({
  env: { ...env, ADMIN_EMAIL: ["admin@example.com"] },
}));
mock.module("isolated-vm", () => ({ default: {} }));
mock.module("@typebot.io/prisma", () => ({
  default: {
    typebot: {
      findFirst: async ({
        where,
      }: {
        where: Prisma.Prisma.TypebotWhereInput;
      }) => (isAllowedBy(where) ? typebot : null),
    },
  },
}));
const httpRequestBlock = await import(
  "@typebot.io/bot-engine/blocks/integrations/httpRequest/executeHttpRequestBlock"
);
mock.module(
  "@typebot.io/bot-engine/blocks/integrations/httpRequest/executeHttpRequestBlock",
  () => ({ ...httpRequestBlock, executeHttpRequest: sendRequest }),
);

const { handleTestHttpRequest } = await import("./handleTestHttpRequest");

const testRequest = () =>
  handleTestHttpRequest({
    input: {
      typebotId: "typebot-id",
      blockId: "http",
      variables: [{ id: "order", name: "Order", value: "2" }],
    },
    context: {
      user: { id: "user-id", email: access.email ?? "user@example.com" },
    },
  });

beforeEach(() => {
  sendRequest.mockReset().mockImplementation(async ({ url }) => ({
    response: { statusCode: 200, data: url },
  }));
});

describe("handleTestHttpRequest", () => {
  it.each<[string, Access]>([
    ["a user without access", {}],
    [
      "a collaborator removed from the workspace",
      { collaborationType: CollaborationType.WRITE },
    ],
    [
      "a read-only collaborator who is a workspace guest",
      { collaborationType: CollaborationType.READ, role: WorkspaceRole.GUEST },
    ],
    ["an instance admin outside the workspace", { email: "admin@example.com" }],
  ])("refuses %s without sending the request", async (_, userAccess) => {
    access = userAccess;

    await expect(testRequest()).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(sendRequest).not.toHaveBeenCalled();
  });

  it.each<[string, Access]>([
    [
      "a collaborator with write access",
      { collaborationType: CollaborationType.WRITE, role: WorkspaceRole.GUEST },
    ],
    [
      "a collaborator with full access",
      {
        collaborationType: CollaborationType.FULL_ACCESS,
        role: WorkspaceRole.GUEST,
      },
    ],
    ["a workspace member", { role: WorkspaceRole.MEMBER }],
  ])("sends the request for %s", async (_, userAccess) => {
    access = userAccess;

    expect(await testRequest()).toEqual({
      statusCode: 200,
      data: "https://example.com/2",
    });
  });
});

const isAllowedBy = ({ OR }: Prisma.Prisma.TypebotWhereInput) =>
  !Array.isArray(OR) ||
  OR.some(
    ({ workspace, collaborators }) =>
      (!workspace ||
        (access.role !== undefined &&
          access.role !== getRefusedValue(workspace.members?.some?.role))) &&
      (!collaborators ||
        (access.collaborationType !== undefined &&
          access.collaborationType !==
            getRefusedValue(collaborators.some?.type))),
  );

const getRefusedValue = (filter: unknown) =>
  filter && typeof filter === "object" && "not" in filter
    ? filter.not
    : undefined;
