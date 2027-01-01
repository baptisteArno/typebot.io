import { beforeEach, describe, expect, it, vi } from "vitest";

type CachedMediaId = { mediaId: string; expiresAt: Date };

const cachedMediaIds = vi.hoisted(() => new Map<string, CachedMediaId>());

vi.mock("@typebot.io/prisma", () => {
  type Key = { publicTypebotId: string; provider: string; fileHash: string };
  type Where = { publicTypebotId_provider_fileHash: Key };
  const toRowId = ({ publicTypebotId, provider, fileHash }: Key) =>
    [publicTypebotId, provider, fileHash].join("|");
  return {
    default: {
      runtimeMediaIdCache: {
        findUnique: async ({ where }: { where: Where }) =>
          cachedMediaIds.get(toRowId(where.publicTypebotId_provider_fileHash)),
        upsert: async ({
          where,
          create,
          update,
        }: {
          where: Where;
          create: CachedMediaId;
          update: CachedMediaId;
        }) => {
          const rowId = toRowId(where.publicTypebotId_provider_fileHash);
          cachedMediaIds.set(
            rowId,
            cachedMediaIds.has(rowId) ? update : create,
          );
        },
      },
    },
  };
});

const { getOrUploadMedia } = await import("./getOrUploadMedia");

const origin = "http://93.184.216.34";
let fileAt: (url: URL) => { content: string; mimeType?: string };
let uploadsCount: number;

const sendMedia = (pathWithQuery: string) =>
  getOrUploadMedia({
    url: `${origin}${pathWithQuery}`,
    cache: {
      publicTypebotId: "public-bot",
      credentials: { provider: "360dialog", apiKey: "fixture-key" },
    },
  });

beforeEach(() => {
  cachedMediaIds.clear();
  uploadsCount = 0;
  vi.stubGlobal(
    "fetch",
    async (input: string | Request, init?: RequestInit) => {
      const request = new Request(input, init);
      if (request.method === "POST") {
        uploadsCount += 1;
        return Response.json({ id: `media-${uploadsCount}` });
      }
      const { content, mimeType = "image/jpeg" } = fileAt(new URL(request.url));
      return new Response(content, { headers: { "content-type": mimeType } });
    },
  );
});

describe("getOrUploadMedia", () => {
  it("keeps files with different contents separate", async () => {
    fileAt = (url) => ({
      content: `file ${url.searchParams.get("id")}`,
    });

    expect(await sendMedia("/file.jpg?id=1")).toBe("media-1");
    expect(await sendMedia("/file.jpg?id=2")).toBe("media-2");
  });

  it("sends the current file when the same URL now returns another one", async () => {
    fileAt = () => ({ content: "first version" });
    expect(await sendMedia("/current.jpg")).toBe("media-1");

    fileAt = () => ({ content: "second version" });
    expect(await sendMedia("/current.jpg")).toBe("media-2");
  });

  it("ignores media IDs stored under a URL", async () => {
    cachedMediaIds.set(`public-bot|DIALOG360|${origin}/file.jpg`, {
      mediaId: "media-stored-under-url",
      expiresAt: new Date(Date.now() + 1000 * 60 * 60),
    });
    fileAt = () => ({ content: "file" });

    expect(await sendMedia("/file.jpg")).toBe("media-1");
  });

  it("uploads a file once when its signed URL changes", async () => {
    fileAt = () => ({ content: "logo" });

    expect(await sendMedia("/logo.jpg?signature=a")).toBe("media-1");
    expect(await sendMedia("/logo.jpg?signature=b")).toBe("media-1");
    expect(uploadsCount).toBe(1);
  });

  it("uploads a file again once its media ID has expired", async () => {
    fileAt = () => ({ content: "logo" });
    expect(await sendMedia("/logo.jpg")).toBe("media-1");

    for (const cached of cachedMediaIds.values())
      cached.expiresAt = new Date(Date.now() - 1000);

    expect(await sendMedia("/logo.jpg")).toBe("media-2");
    expect(await sendMedia("/logo.jpg")).toBe("media-2");
  });

  it("uploads the same content again when its MIME type differs", async () => {
    fileAt = () => ({ content: "file", mimeType: "image/jpeg" });
    expect(await sendMedia("/file")).toBe("media-1");

    fileAt = () => ({ content: "file", mimeType: "image/png" });
    expect(await sendMedia("/file")).toBe("media-2");
  });

  it("doesn't download a media from a private host", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    vi.spyOn(console, "warn").mockImplementation(() => {});

    expect(
      await getOrUploadMedia({
        url: "http://10.0.0.1/image.png",
        cache: {
          publicTypebotId: "public-bot",
          credentials: { provider: "360dialog", apiKey: "fixture-key" },
        },
      }),
    ).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
