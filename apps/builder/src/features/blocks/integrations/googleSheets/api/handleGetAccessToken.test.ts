import { describe, expect, it, mock } from "bun:test";
import { WorkspaceRole } from "@typebot.io/prisma/enum";

process.env.SKIP_ENV_CHECK = "true";
process.env.NEXTAUTH_URL = "https://app.typebot.io";

const workspaceFindFirst = mock();
const decrypt = mock();

mock.module("@typebot.io/prisma", () => ({
  default: { workspace: { findFirst: workspaceFindFirst } },
}));
mock.module("@typebot.io/credentials/decrypt", () => ({ decrypt }));

const { handleGetAccessToken } = await import("./handleGetAccessToken");

const user = { id: "user-id", email: "user@example.com" };

describe("handleGetAccessToken", () => {
  it("asks to reconnect when expired credentials have no refresh token", async () => {
    workspaceFindFirst.mockResolvedValue({
      id: "workspace-id",
      members: [{ userId: user.id, role: WorkspaceRole.ADMIN }],
      credentials: [
        {
          type: "google sheets",
          workspaceId: "workspace-id",
          data: "data",
          iv: "iv",
        },
      ],
    });
    decrypt.mockResolvedValue({
      access_token: "expired-token",
      expiry_date: Date.now() - 60_000,
    });

    await expect(
      handleGetAccessToken({
        input: { workspaceId: "workspace-id", credentialsId: "credentials-id" },
        context: { user },
      }),
    ).rejects.toMatchObject({
      code: "BAD_REQUEST",
      message:
        "Google Sheets access has expired. Reconnect your Google account.",
    });
  });
});
