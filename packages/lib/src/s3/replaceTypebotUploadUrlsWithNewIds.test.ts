import { beforeEach, describe, expect, it, mock } from "bun:test";

process.env.SKIP_ENV_CHECK = "true";

const listObjects = mock();

mock.module("./isS3Configured", () => ({
  isS3Configured: () => true,
  hasS3Config: () => true,
}));
mock.module("./initClient", () => ({
  initClient: () => ({ listObjectsV2: listObjects }),
}));

const { replaceTypebotUploadUrlsWithNewIds } = await import(
  "./replaceTypebotUploadUrlsWithNewIds"
);

const target = { workspaceId: "target-workspace", typebotId: "new-bot" };

beforeEach(() => {
  listObjects.mockReset();
  listObjects.mockImplementation(async function* () {});
});

describe("replaceTypebotUploadUrlsWithNewIds", () => {
  it("does not list the bucket without an authorized source", async () => {
    const typebot = { id: "source-bot", workspaceId: "source-workspace" };

    await expect(
      replaceTypebotUploadUrlsWithNewIds({
        typebot,
        source: undefined,
        target,
      }),
    ).resolves.toEqual({ typebot, filesToCopy: [] });
    expect(listObjects).not.toHaveBeenCalled();
  });

  it.each([
    "../other-workspace",
    "",
  ])("rejects a malformed source id before listing the bucket: %s", async (typebotId) => {
    await expect(
      replaceTypebotUploadUrlsWithNewIds({
        typebot: {},
        source: { workspaceId: "source-workspace", typebotId },
        target,
      }),
    ).rejects.toThrow("Invalid upload path segment");
    expect(listObjects).not.toHaveBeenCalled();
  });
});
