import { afterAll, describe, expect, it, mock } from "bun:test";

const storedObjects = new Map<string, { body: string; headers: Headers }>();

const storage = Bun.serve({
  hostname: "127.0.0.1",
  port: 0,
  async fetch(request) {
    const { pathname } = new URL(request.url);
    if (request.method === "PUT") {
      storedObjects.set(pathname, {
        body: await request.text(),
        headers: request.headers,
      });
      return new Response(null, { headers: { etag: "etag" } });
    }
    const object = storedObjects.get(pathname);
    if (!object) return new Response(null, { status: 404 });
    const contentDisposition = object.headers.get("content-disposition");
    return new Response(object.body, {
      headers: {
        "content-type": object.headers.get("content-type") ?? "",
        ...(contentDisposition
          ? { "content-disposition": contentDisposition }
          : {}),
      },
    });
  },
});

mock.module("@typebot.io/env", () => ({
  env: {
    S3_ENDPOINT: "127.0.0.1",
    S3_PORT: storage.port,
    S3_SSL: false,
    S3_BUCKET: "typebot",
    S3_REGION: "us-east-1",
    S3_ACCESS_KEY: "minio",
    S3_SECRET_KEY: "minio123",
  },
}));

const { uploadFileToBucket } = await import("./uploadFileToBucket");

const uploadAndOpen = async (mimeType: string) =>
  fetch(
    await uploadFileToBucket({
      key: "tmp/file",
      file: Buffer.from("content"),
      mimeType,
    }),
  );

describe("uploadFileToBucket", () => {
  afterAll(() => {
    storage.stop(true);
    mock.restore();
  });

  it.each([
    ["image/png", "image/png"],
    ["image/jpeg", "image/jpeg"],
    ["audio/ogg; codecs=opus", "audio/ogg"],
    ["video/mp4", "video/mp4"],
    ["Application/PDF", "application/pdf"],
  ])("lets a browser display %s", async (mimeType, storedType) => {
    const response = await uploadAndOpen(mimeType);

    expect(await response.text()).toBe("content");
    expect(response.headers.get("content-type")).toBe(storedType);
    expect(response.headers.get("content-disposition")).toBeNull();
  });

  it.each([
    "text/html",
    "Text/HTML; charset=utf-8",
    "image/svg+xml",
    "application/xhtml+xml",
    "application/xml",
    "",
  ])("makes a browser download %p as a generic file", async (mimeType) => {
    const response = await uploadAndOpen(mimeType);

    expect(response.headers.get("content-type")).toBe(
      "application/octet-stream",
    );
    expect(response.headers.get("content-disposition")).toBe("attachment");
  });

  it.each([
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    "application/atom+xml",
    "text/plain",
    "image/png, text/html",
  ])("makes a browser download %p under its own type", async (mimeType) => {
    const response = await uploadAndOpen(mimeType);

    expect(response.headers.get("content-type")).toBe(mimeType);
    expect(response.headers.get("content-disposition")).toBe("attachment");
  });
});
