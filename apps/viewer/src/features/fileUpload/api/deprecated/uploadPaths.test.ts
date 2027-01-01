import { beforeEach, describe, expect, it, mock } from "bun:test";

let signedPaths: string[];
let bot: { isArchived: boolean; isClosed: boolean; isSuspended: boolean };

mock.module("isolated-vm", () => ({
  default: {},
  Isolate: class {},
  Reference: class {},
}));
mock.module("@typebot.io/env", () => ({
  env: {
    S3_ENDPOINT: "s3.example.com",
    S3_ACCESS_KEY: "key",
    S3_SECRET_KEY: "secret",
  },
}));
mock.module("@typebot.io/prisma", () => ({
  default: {
    publicTypebot: {
      findFirst: async ({
        where,
      }: {
        where: {
          typebot: {
            isArchived: boolean;
            isClosed: boolean;
            workspace: { isSuspended: boolean };
          };
        };
      }) =>
        where.typebot.isArchived === bot.isArchived &&
        where.typebot.isClosed === bot.isClosed &&
        where.typebot.workspace.isSuspended === bot.isSuspended
          ? {
              version: "6.1",
              typebotId: "bot",
              typebot: { workspaceId: "workspace" },
              groups: [
                {
                  id: "group",
                  title: "Group",
                  graphCoordinates: { x: 0, y: 0 },
                  blocks: [{ id: "file", type: "file input" }],
                },
              ],
            }
          : null,
    },
  },
}));
mock.module("@typebot.io/lib/s3/deprecated/generatePresignedUrl", () => ({
  generatePresignedUrl: async ({ filePath }: { filePath: string }) => {
    signedPaths.push(filePath);
    return `https://s3.example.com/${filePath}?signature`;
  },
}));
mock.module("@typebot.io/lib/s3/generatePresignedPostPolicy", () => ({
  generatePresignedPostPolicy: async ({ filePath }: { filePath: string }) => {
    signedPaths.push(filePath);
    return {
      postURL: "https://s3.example.com",
      formData: { key: filePath },
    };
  },
}));

const { router } = await import("@/helpers/server/trpc");
const { getUploadUrl } = await import("./getUploadUrl");
const { generateUploadUrlV1 } = await import("./generateUploadUrlV1");

const visitor = router({ getUploadUrl, generateUploadUrlV1 }).createCaller({
  user: undefined,
  origin: undefined,
  iframeReferrerOrigin: undefined,
});

const routes = {
  "storage/upload-url": () =>
    visitor.getUploadUrl({
      typebotId: "bot",
      blockId: "file",
      filePath: "public/results/result/file/my photo.png",
    }),
  "v1/generate-upload-url": () =>
    visitor.generateUploadUrlV1({
      filePathProps: {
        typebotId: "bot",
        blockId: "file",
        resultId: "result",
        fileName: "my photo.png",
      },
    }),
};

beforeEach(() => {
  signedPaths = [];
  bot = { isArchived: false, isClosed: false, isSuspended: false };
});

it.each(Object.entries(routes))(
  "%s gives old embeds a new place of their bot for each file",
  async (_name, askUploadUrl) => {
    await askUploadUrl();
    await askUploadUrl();

    const [first, second] = signedPaths;
    for (const path of [first, second])
      expect(path).toMatch(
        /^public\/workspaces\/workspace\/typebots\/bot\/results\/result\/(blocks\/file\/)?\w+\/my photo\.png$/,
      );
    expect(first).not.toBe(second);
  },
);

it.each([
  "public/workspaces/other/avatar.png",
  "private/workspaces/other/typebots/other/results/result/file.pdf",
  "public/results/../../private/workspaces/other/file.pdf",
  "public/results/result/file/../../../workspaces/other/avatar.png",
])("storage/upload-url signs nothing for %s", async (filePath) => {
  await expect(
    visitor.getUploadUrl({ typebotId: "bot", blockId: "file", filePath }),
  ).rejects.toMatchObject({ code: "BAD_REQUEST" });
  expect(signedPaths).toEqual([]);
});

describe.each(Object.entries(routes))("%s", (_name, askUploadUrl) => {
  it.each(["isArchived", "isClosed", "isSuspended"] as const)(
    "signs nothing for a bot that %s",
    async (state) => {
      bot[state] = true;
      await expect(askUploadUrl()).rejects.toMatchObject({
        code: "BAD_REQUEST",
      });
      expect(signedPaths).toEqual([]);
    },
  );
});
