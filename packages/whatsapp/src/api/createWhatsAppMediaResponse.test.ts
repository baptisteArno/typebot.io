import { OpenAPIHandler } from "@orpc/openapi/fetch";
import { createContext } from "@typebot.io/config/orpc/builder/context";
import { WorkspaceRole } from "@typebot.io/prisma/enum";
import { UserId } from "@typebot.io/shared-core/domain";
import { Effect } from "effect";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { signWhatsAppPreviewMedia } from "../signWhatsAppPreviewMedia";
import { builderWhatsAppRouter } from "./router";

const mocks = vi.hoisted(() => ({
  findTypebot: vi.fn(),
  downloadMedia: vi.fn(),
}));

vi.mock("@typebot.io/env", () => ({
  env: {
    ENCRYPTION_SECRET: "12345678901234567890123456789012",
    META_SYSTEM_USER_TOKEN: "local-test-token",
  },
}));
vi.mock("@typebot.io/prisma", () => ({
  default: { typebot: { findFirst: mocks.findTypebot } },
}));
vi.mock("@typebot.io/credentials/decrypt", () => ({
  decrypt: async () => ({ provider: "360dialog", apiKey: "test" }),
}));
vi.mock("../downloadMedia", () => ({ downloadMedia: mocks.downloadMedia }));
// These load the bot engine, which the media routes do not use.
vi.mock("./handlePreviewWebhookRequest", async () => ({
  handlePreviewWebhookRequest: vi.fn(),
  previewWebhookRequestInputSchema: (await import("zod")).z.object({}),
}));
vi.mock("./handleProductionWebhookRequest", async () => ({
  handleProductionWebhookRequest: vi.fn(),
  productionWebhookRequestInputSchema: (await import("zod")).z.object({}),
}));
vi.mock("./handleStartWhatsAppPreview", async () => ({
  handleStartWhatsAppPreview: vi.fn(),
  startWhatsAppPreviewInputSchema: (await import("zod")).z.object({}),
  startWhatsAppPreviewOutputSchema: (await import("zod")).z.object({}),
}));

const userId = UserId.makeUnsafe("member-id");
const file = new Uint8Array([1, 2]);
const handler = new OpenAPIHandler(builderWhatsAppRouter);

const getMedia = async (path: string, mimeType: string) => {
  mocks.downloadMedia.mockReturnValue(Effect.succeed({ file, mimeType }));
  const { response } = await handler.handle(
    new Request(`http://localhost:3000/api/typebots/bot-id/whatsapp/${path}`),
    {
      prefix: "/api",
      context: createContext({
        authenticate: async () => ({
          id: userId,
          email: "member@example.com",
          groupTitlesAutoGeneration: null,
        }),
      }),
    },
  );
  if (!response) throw new Error("No route matched");
  return response;
};

describe.each([
  ["media", "media/1234567890"],
  [
    "preview media",
    `media/preview/1234567890?signature=${signWhatsAppPreviewMedia({
      typebotId: "bot-id",
      mediaId: "1234567890",
    })}`,
  ],
])("WhatsApp %s HTTP response", (_name, path) => {
  beforeEach(() => {
    mocks.findTypebot.mockResolvedValue({
      whatsAppCredentialsId: "credentials-id",
      collaborators: [],
      workspace: {
        isSuspended: false,
        isPastDue: false,
        credentials: [{ id: "credentials-id", data: "", iv: "" }],
        members: [{ userId, role: WorkspaceRole.MEMBER }],
      },
    });
  });

  it.each([
    "text/html",
    "Text/HTML; charset=utf-8",
    "image/svg+xml",
    "application/xhtml+xml",
    "application/atom+xml",
    "text/plain",
    "application/x-unknown",
    "",
  ])("downloads a file announced as %j", async (mimeType) => {
    const response = await getMedia(path, mimeType);

    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe(
      "application/octet-stream",
    );
    expect(response.headers.get("content-disposition")).toBe("attachment");
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(file);
  });

  it.each([
    ["image/jpeg", "image/jpeg"],
    ["image/webp", "image/webp"],
    ["IMAGE/PNG; charset=x", "image/png"],
    ["image/png;x, text/html", "image/png"],
    ["audio/ogg; codecs=opus", "audio/ogg"],
    ["video/mp4", "video/mp4"],
    ["application/pdf", "application/pdf"],
  ])("displays a file announced as %j as %s", async (mimeType, contentType) => {
    const response = await getMedia(path, mimeType);

    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe(contentType);
    expect(response.headers.get("content-disposition")).toMatch(/^inline/);
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(file);
  });

  it("keeps the file out of shared caches", async () => {
    const response = await getMedia(path, "image/png");

    expect(response.headers.get("cache-control")).toBe(
      "private, max-age=86400",
    );
  });
});
