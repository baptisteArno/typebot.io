import { expect, it, vi } from "vitest";

vi.mock("@typebot.io/bot-engine/mediaCache/getMediaIdFromCache", () => ({
  getMediaIdFromCache: async () => undefined,
}));
vi.mock("@typebot.io/bot-engine/mediaCache/insertMediaIdToCache", () => ({
  insertMediaIdToCache: async () => {},
}));

const { getOrUploadMedia } = await import("./getOrUploadMedia");

it("doesn't download a media from a private host", async () => {
  const fetchMock = vi.fn(async () => Response.json({ id: "media" }));
  vi.stubGlobal("fetch", fetchMock);
  vi.spyOn(console, "warn").mockImplementation(() => {});

  const upload = (url: string) =>
    getOrUploadMedia({
      url,
      cache: {
        publicTypebotId: "public-bot",
        credentials: {
          provider: "360dialog",
          apiKey: "fixture-key",
        },
      },
    });

  expect(await upload("http://10.0.0.1/image.png")).toBeNull();
  expect(fetchMock).not.toHaveBeenCalled();
  expect(await upload("http://93.184.216.34/image.png")).toBe("media");
  vi.unstubAllGlobals();
});
