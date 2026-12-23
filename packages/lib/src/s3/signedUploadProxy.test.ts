import { afterAll, describe, expect, it, mock } from "bun:test";

const storedObjects = new Map<string, Headers>();

const storage = Bun.serve({
  hostname: "127.0.0.1",
  port: 0,
  fetch(request) {
    storedObjects.set(new URL(request.url).pathname, request.headers);
    return new Response(null, { headers: { etag: "etag" } });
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

mock.module("@typebot.io/env/getSigningSecret", () => ({
  getSigningSecret: () => "12345678901234567890123456789012",
}));

const { generateSignedUploadProxyUrl, uploadFileFromSignedUploadProxyToken } =
  await import("./signedUploadProxy");

const uploadAndReadStoredHeaders = async (fileType: string) => {
  const { presignedUrl } = generateSignedUploadProxyUrl({
    baseUrl: "http://localhost:3001",
    filePath: "public/tmp/file",
    fileType,
  });
  await uploadFileFromSignedUploadProxyToken({
    token: decodeURIComponent(presignedUrl.split("/").at(-1) ?? ""),
    request: new Request(presignedUrl, {
      method: "PUT",
      body: "content",
      headers: { "Content-Type": "text/html" },
    }),
    withOwner: (_key, upload) => upload(),
  });
  const headers = storedObjects.get("/typebot/public/tmp/file");
  return {
    contentType: headers?.get("content-type"),
    contentDisposition: headers?.get("content-disposition"),
  };
};

describe("signed upload proxy", () => {
  afterAll(() => {
    storage.stop(true);
    mock.restore();
  });

  it.each([
    "image/png",
    "image/x-icon",
    "audio/mpeg",
    "audio/x-m4a",
    "audio/flac",
    "video/mp4",
    "video/x-m4v",
    "video/matroska",
    "application/pdf",
  ])("lets a browser display %s", async (fileType) => {
    expect(await uploadAndReadStoredHeaders(fileType)).toEqual({
      contentType: fileType,
      contentDisposition: null,
    });
  });

  it.each([
    "image/png, text/html",
    "application/rss+xml",
    "text/plain",
    "application/json",
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  ])("makes a browser download %p under its own type", async (fileType) => {
    expect(await uploadAndReadStoredHeaders(fileType)).toEqual({
      contentType: fileType,
      contentDisposition: "attachment",
    });
  });

  it.each([
    "text/html",
    "image/svg+xml",
  ])("makes a browser download %s as a generic file", async (fileType) => {
    expect(await uploadAndReadStoredHeaders(fileType)).toEqual({
      contentType: "application/octet-stream",
      contentDisposition: "attachment",
    });
  });
});
