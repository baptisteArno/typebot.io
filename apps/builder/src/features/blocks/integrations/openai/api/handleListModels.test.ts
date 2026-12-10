import { beforeEach, describe, expect, it, mock } from "bun:test";
import { WorkspaceRole } from "@typebot.io/prisma/enum";

process.env.SKIP_ENV_CHECK = "true";

const workspaceFindFirst = mock();
const decrypt = mock();

mock.module("@typebot.io/prisma", () => ({
  default: { workspace: { findFirst: workspaceFindFirst } },
}));
mock.module("@typebot.io/credentials/decrypt", () => ({ decrypt }));

const { RejectedRequestORPCError } = await import(
  "@typebot.io/config/orpc/RejectedRequestORPCError"
);
const { handleListModels } = await import("./handleListModels");

const user = { id: "user-id", email: "user@example.com" };

const listModels = (baseUrl: string) =>
  handleListModels({
    input: {
      credentialsId: "credentials-id",
      workspaceId: "workspace-id",
      baseUrl,
      type: "gpt",
    },
    context: { user },
  });

describe("handleListModels", () => {
  beforeEach(() => {
    workspaceFindFirst.mockResolvedValue({
      members: [{ userId: user.id, role: WorkspaceRole.ADMIN }],
      credentials: [{ id: "credentials-id", data: "data", iv: "iv" }],
    });
    decrypt.mockResolvedValue({ apiKey: "sk-user" });
  });

  it("answers 400 when the SSRF guard blocks the user's base URL", async () => {
    const error = await listModels("http://127.0.0.1:1/v1").catch((err) => err);

    expect(error).toBeInstanceOf(RejectedRequestORPCError);
    expect(error).toMatchObject({
      code: "BAD_REQUEST",
      message: "Couldn't reach 127.0.0.1:1. Check the base URL.",
    });
  }, 15_000);

  it.each([
    "api.example.com/v1",
    "blob:https://api.openai.com/example",
  ])("answers 400 for a base URL that isn't an HTTP URL: %s", async (baseUrl) => {
    await expect(listModels(baseUrl)).rejects.toMatchObject({
      code: "BAD_REQUEST",
    });
  });
});
