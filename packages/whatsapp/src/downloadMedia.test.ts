import ky from "ky";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { downloadMedia } from "./downloadMedia";
import {
  InvalidWhatsAppMediaIdError,
  InvalidWhatsAppMediaResponseError,
  WhatsAppMediaNotFoundError,
} from "./whatsAppMediaErrors";

const mocks = vi.hoisted(() => ({
  kyGet: vi.fn(),
}));

vi.mock("@typebot.io/lib/ky", () => ({
  ky: { get: mocks.kyGet },
}));

vi.mock("@typebot.io/env", () => ({
  env: { WHATSAPP_CLOUD_API_URL: "https://graph.facebook.com" },
}));

const metaCredentials = {
  provider: "meta",
  systemUserAccessToken: "system-user-token",
  phoneNumberId: "phone-number-id",
} as const;

const dialog360Credentials = {
  provider: "360dialog",
  apiKey: "dialog-360-key",
  phoneNumberId: "phone-number-id",
} as const;

const mediaId = "1234567890";

const respondWith = ({
  mediaObject,
  file = new Uint8Array([1, 2, 3]),
}: {
  mediaObject: unknown;
  file?: Uint8Array;
}) => {
  mocks.kyGet
    .mockReturnValueOnce({ json: async () => mediaObject })
    .mockReturnValueOnce({ arrayBuffer: async () => file.buffer });
};

const requestedUrls = () =>
  mocks.kyGet.mock.calls.map(([url]) => new URL(url).toString());

describe("downloadMedia", () => {
  beforeEach(() => {
    mocks.kyGet.mockReset();
  });

  it("downloads Meta media from the lookaside host with the system token", async () => {
    respondWith({
      mediaObject: {
        url: "https://lookaside.fbsbx.com/whatsapp_business/attachments/?mid=1234567890",
        mime_type: "image/jpeg",
      },
    });

    const media = await downloadMedia({
      mediaId,
      credentials: metaCredentials,
    });

    expect(media.mimeType).toBe("image/jpeg");
    expect([...media.file]).toEqual([1, 2, 3]);
    expect(requestedUrls()).toEqual([
      "https://graph.facebook.com/v17.0/1234567890",
      "https://lookaside.fbsbx.com/whatsapp_business/attachments/?mid=1234567890",
    ]);
    expect(mocks.kyGet.mock.calls[1]?.[1].headers.Authorization).toBe(
      "Bearer system-user-token",
    );
  });

  it("downloads 360dialog media through the 360dialog host only", async () => {
    respondWith({
      mediaObject: {
        url: "https://attacker.example/whatsapp_business/attachments/?mid=1234567890",
        mime_type: "audio/ogg",
      },
    });

    const media = await downloadMedia({
      mediaId,
      credentials: dialog360Credentials,
    });

    expect(media.mimeType).toBe("audio/ogg");
    expect(requestedUrls()).toEqual([
      "https://waba-v2.360dialog.io/1234567890",
      "https://waba-v2.360dialog.io/whatsapp_business/attachments/?mid=1234567890",
    ]);
  });

  it.each([
    "me",
    "me?fields=name.as(url)",
    "1234567890/../me",
    "1234567890?fields=url",
    "1234567890#fragment",
    "1234567890%2Fme",
    "",
  ])("rejects media ID %p before any request", async (invalidMediaId) => {
    for (const credentials of [metaCredentials, dialog360Credentials])
      await expect(
        downloadMedia({ mediaId: invalidMediaId, credentials }),
      ).rejects.toBeInstanceOf(InvalidWhatsAppMediaIdError);
    expect(mocks.kyGet).not.toHaveBeenCalled();
  });

  it.each([
    "https://attacker.example/steal",
    "http://lookaside.fbsbx.com/whatsapp_business/attachments/?mid=1",
    "https://lookaside.fbsbx.com.attacker.example/",
    "https://lookaside.fbsbx.com@attacker.example/",
    "https://graph.facebook.com/v17.0/me",
  ])("never sends the system token to %s", async (url) => {
    respondWith({ mediaObject: { url, mime_type: "image/jpeg" } });

    await expect(
      downloadMedia({ mediaId, credentials: metaCredentials }),
    ).rejects.toBeInstanceOf(InvalidWhatsAppMediaResponseError);
    expect(mocks.kyGet).toHaveBeenCalledTimes(1);
  });

  it("rejects a Graph object without a media URL", async () => {
    respondWith({ mediaObject: { id: mediaId, name: "Typebot" } });

    await expect(
      downloadMedia({ mediaId, credentials: metaCredentials }),
    ).rejects.toBeInstanceOf(InvalidWhatsAppMediaResponseError);
    expect(mocks.kyGet).toHaveBeenCalledTimes(1);
  });

  it.each([
    400, 404,
  ])("reports Graph status %i as unknown media", async (status) => {
    const graphError = await createHttpError(status);
    mocks.kyGet.mockReturnValueOnce({
      json: async () => {
        throw graphError;
      },
    });

    await expect(
      downloadMedia({ mediaId, credentials: metaCredentials }),
    ).rejects.toBeInstanceOf(WhatsAppMediaNotFoundError);
  });

  it("keeps other Graph failures unchanged", async () => {
    const serverError = await createHttpError(500);
    mocks.kyGet.mockReturnValueOnce({
      json: async () => {
        throw serverError;
      },
    });

    await expect(
      downloadMedia({ mediaId, credentials: metaCredentials }),
    ).rejects.toBe(serverError);
  });
});

const createHttpError = (status: number) =>
  ky
    .get("https://graph.facebook.com/v17.0/1234567890", {
      fetch: async () => new Response(null, { status }),
      retry: 0,
    })
    .json()
    .catch((error: unknown) => error);
