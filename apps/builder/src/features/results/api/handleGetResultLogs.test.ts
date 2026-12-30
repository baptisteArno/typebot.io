import { beforeEach, describe, expect, it, mock } from "bun:test";
import { CollaborationType, WorkspaceRole } from "@typebot.io/prisma/enum";

const typebotFindUnique = mock();
const logFindMany = mock();

process.env.SKIP_ENV_CHECK = "true";
process.env.ENCRYPTION_SECRET = "12345678901234567890123456789012";
process.env.NEXTAUTH_URL = "https://app.typebot.io";

mock.module("@typebot.io/prisma", () => ({
  default: {
    typebot: { findUnique: typebotFindUnique },
    log: { findMany: logFindMany },
  },
}));

const { handleGetResultLogs } = await import("./handleGetResultLogs");

const guest = { id: "guest-id", email: "guest@example.com" };

describe("handleGetResultLogs", () => {
  beforeEach(() => {
    typebotFindUnique.mockReset();
    logFindMany.mockReset();
  });

  it("does not expose logs to a non-collaborating guest", async () => {
    typebotFindUnique.mockResolvedValue({
      id: "typebot-id",
      groups: [],
      collaborators: [],
      workspace: {
        isSuspended: false,
        isPastDue: false,
        members: [{ userId: guest.id, role: WorkspaceRole.GUEST }],
      },
    });

    await expect(
      handleGetResultLogs({
        input: { typebotId: "typebot-id", resultId: "result-id" },
        context: { user: guest },
      }),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });

    expect(logFindMany).not.toHaveBeenCalled();
  });

  const logs = [
    {
      id: "current",
      status: "success",
      context: null,
      description: "Webhook successfuly executed.",
      details: '{"statusCode":200,"response":"PRIVATE"}',
    },
    {
      id: "before-august-2023",
      status: "error",
      context: null,
      description: "Webhook returned error: PRIVATE\nPRIVATE",
      details: null,
    },
    {
      id: "email",
      status: "error",
      context: "While sending email",
      description: "Email not sent",
      details: '{"to":"PRIVATE"}',
    },
  ];
  const getLogs = async (type: CollaborationType) => {
    typebotFindUnique.mockResolvedValue({
      id: "typebot-id",
      groups: [],
      collaborators: [{ userId: guest.id, type }],
      workspace: {
        isSuspended: false,
        isPastDue: false,
        members: [{ userId: guest.id, role: WorkspaceRole.GUEST }],
      },
    });
    logFindMany.mockResolvedValue(logs);
    return handleGetResultLogs({
      input: { typebotId: "typebot-id", resultId: "result-id" },
      context: { user: guest },
    });
  };

  it("shows what ran, without its content, to a guest who can only read the bot", async () => {
    const response = await getLogs(CollaborationType.READ);

    expect(JSON.stringify(response)).not.toContain("PRIVATE");
    expect(response.logs).toMatchObject([
      { status: "success", description: "Webhook successfuly executed." },
      { status: "error", description: "Webhook returned error" },
      { status: "error", description: "Email not sent" },
    ]);
  });

  it.each([
    CollaborationType.WRITE,
    CollaborationType.FULL_ACCESS,
  ])("shows whole logs to a guest with %s access", async (type) => {
    expect(await getLogs(type)).toMatchObject({ logs });
  });
});
