import { beforeEach, describe, expect, it, mock } from "bun:test";
import { call } from "@orpc/server";
import { WorkspaceRole } from "@typebot.io/prisma/enum";

process.env.SKIP_ENV_CHECK = "true";
process.env.ENCRYPTION_SECRET = "12345678901234567890123456789012";
process.env.NEXTAUTH_URL = "https://app.typebot.io";

const userCredentialsUpdateMany = mock();
const credentialsUpdateMany = mock();
const workspaceFindFirst = mock();
const captureException = mock();

mock.module("@sentry/nextjs", () => ({
  setUser: mock(),
  addBreadcrumb: mock(),
  captureException,
}));
mock.module("@typebot.io/prisma", () => ({
  default: {
    userCredentials: { updateMany: userCredentialsUpdateMany },
    credentials: { updateMany: credentialsUpdateMany },
    workspace: { findFirst: workspaceFindFirst },
  },
}));

const { credentialsRouter } = await import("./router");

const user = { id: "user-id", email: "user@example.com" };
const context = {
  authenticate: mock(async () => ({
    ...user,
    groupTitlesAutoGeneration: null,
  })),
};
const credentials = {
  type: "smtp" as const,
  name: "SMTP",
  data: { port: 25, from: {} },
};

describe("updateCredentials", () => {
  beforeEach(() => {
    userCredentialsUpdateMany.mockReset();
    credentialsUpdateMany.mockReset();
    workspaceFindFirst.mockReset();
    captureException.mockReset();
  });

  it("preserves the personal Sheets update API", async () => {
    userCredentialsUpdateMany.mockResolvedValue({ count: 1 });
    expect(
      await call(
        credentialsRouter.updateCredentials,
        {
          scope: "user",
          credentialsId: "personal-id",
          credentials: {
            type: "google sheets",
            name: user.email,
            data: {},
          },
        },
        { context },
      ),
    ).toEqual({ credentialsId: "personal-id" });
  });

  it("requires the Google consent flow to replace a Sheets connection", async () => {
    await expect(
      call(
        credentialsRouter.updateCredentials,
        {
          scope: "workspace",
          workspaceId: "workspace-id",
          credentialsId: "sheets-id",
          credentials: { type: "google sheets", name: user.email, data: {} },
        },
        { context },
      ),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(credentialsUpdateMany).not.toHaveBeenCalled();
  });

  it("answers 404 and reports a warning for user credentials the caller doesn't own", async () => {
    userCredentialsUpdateMany.mockResolvedValue({ count: 0 });

    await expect(
      call(
        credentialsRouter.updateCredentials,
        { scope: "user", credentialsId: "someone-else", credentials },
        { context },
      ),
    ).rejects.toMatchObject({ code: "NOT_FOUND", status: 404 });

    expect(userCredentialsUpdateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: "someone-else", type: credentials.type, userId: user.id },
      }),
    );
    expect(captureException).toHaveBeenCalledWith(expect.anything(), {
      level: "warning",
    });
  });

  it("answers 404 for workspace credentials outside the workspace", async () => {
    workspaceFindFirst.mockResolvedValue({
      id: "workspace-id",
      members: [{ userId: user.id, role: WorkspaceRole.ADMIN }],
    });
    credentialsUpdateMany.mockResolvedValue({ count: 0 });

    await expect(
      call(
        credentialsRouter.updateCredentials,
        {
          scope: "workspace",
          workspaceId: "workspace-id",
          credentialsId: "other-workspace-credentials",
          credentials,
        },
        { context },
      ),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });

    expect(credentialsUpdateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          id: "other-workspace-credentials",
          type: credentials.type,
          workspaceId: "workspace-id",
        },
      }),
    );
  });

  it("updates credentials the caller owns", async () => {
    userCredentialsUpdateMany.mockResolvedValue({ count: 1 });

    expect(
      await call(
        credentialsRouter.updateCredentials,
        { scope: "user", credentialsId: "own", credentials },
        { context },
      ),
    ).toEqual({ credentialsId: "own" });
    expect(userCredentialsUpdateMany).toHaveBeenCalledWith({
      where: { id: "own", type: credentials.type, userId: user.id },
      data: expect.objectContaining({ refreshReservationId: null }),
    });
    expect(captureException).not.toHaveBeenCalled();
  });

  it("still reports an unexpected database failure as an error", async () => {
    userCredentialsUpdateMany.mockRejectedValue(new Error("Connection lost"));

    await expect(
      call(
        credentialsRouter.updateCredentials,
        { scope: "user", credentialsId: "own", credentials },
        { context },
      ),
    ).rejects.toThrow();

    expect(captureException).toHaveBeenCalledWith(expect.any(Error), {
      level: "error",
    });
  });
});
