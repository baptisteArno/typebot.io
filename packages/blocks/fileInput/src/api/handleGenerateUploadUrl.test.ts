import { beforeEach, describe, expect, it, mock } from "bun:test";
import { InputBlockType } from "@typebot.io/blocks-inputs/constants";
import { z } from "zod";

process.env.DATABASE_URL = "postgres://user:password@localhost:5432/typebot";
process.env.ENCRYPTION_SECRET = "12345678901234567890123456789012";
process.env.NEXTAUTH_URL = "http://localhost:3000";
process.env.NEXT_PUBLIC_VIEWER_URL = "http://localhost:3001";
process.env.S3_ACCESS_KEY = "minio";
process.env.S3_BUCKET = "typebot";
process.env.S3_ENDPOINT = "s3.example.com";
process.env.S3_SECRET_KEY = "miniostorage";
process.env.SKIP_ENV_CHECK = "false";

const getSessionMock = mock();
const publicTypebotFindFirstMock = mock();

mock.module("@typebot.io/chat-session/queries/getSession", () => ({
  getSession: getSessionMock,
}));

mock.module("@typebot.io/prisma", () => ({
  default: {
    publicTypebot: {
      findFirst: publicTypebotFindFirstMock,
    },
  },
}));

const { handleGenerateUploadUrl } = await import("./handleGenerateUploadUrl");

const blockIdFromSession = "block-session";
const resultIdFromSession = "result-session";
const sessionId = "session-id";
const typebotIdFromSession = "typebot-session";
const workspaceIdFromPublicTypebot = "workspace-session";

describe("handleGenerateUploadUrl", () => {
  beforeEach(() => {
    getSessionMock.mockReset();
    publicTypebotFindFirstMock.mockReset();
    getSessionMock.mockResolvedValue(buildSession());
    publicTypebotFindFirstMock.mockResolvedValue(buildPublicTypebot());
  });

  it("uses the owner's key and private route for a merged result", async () => {
    const session = buildSession();
    const [linked] = session.state.typebotsQueue;
    session.state.typebotsQueue.push({
      ...linked,
      typebot: { ...linked.typebot, id: "parent" },
    });
    getSessionMock.mockResolvedValue(session);
    const response = await handleGenerateUploadUrl({
      input: {
        sessionId,
        blockId: "request",
        fileName: "test.png",
        fileType: "image/png",
      },
      context: { apiOrigin: "http://localhost:3001" },
    });
    expect(parseSignedUploadFilePath(response.presignedUrl)).toContain(
      "/typebots/parent/results/result-session/",
    );
    expect(response.fileUrl).toContain(
      "/api/typebots/parent/results/result-session/",
    );
  });

  it("uses the session block for current uploads", async () => {
    const response = await handleGenerateUploadUrl({
      input: {
        sessionId,
        blockId: "block-request",
        fileName: "file.png",
        fileType: "image/png",
        fileSize: 1024,
      },
      context: { apiOrigin: "http://localhost:3001" },
    });

    const filePath = parseSignedUploadFilePath(response.presignedUrl);

    expect(filePath.startsWith(expectedCurrentResultPrefix())).toBe(true);
    expect(filePath.includes("block-request")).toBe(false);
    expect(filePath.endsWith(".png")).toBe(true);
    expect(response.fileUrl.startsWith(expectedCurrentPrivateFileUrl())).toBe(
      true,
    );
    expect(response.maxFileSize).toBe(5);
  });

  it("keeps the original file name in the upload path", async () => {
    const response = await handleGenerateUploadUrl({
      input: {
        sessionId,
        blockId: blockIdFromSession,
        fileName: "Facture 2026 (final).pdf",
        fileType: "application/pdf",
      },
      context: { apiOrigin: "http://localhost:3001" },
    });

    expect(parseSignedUploadFilePath(response.presignedUrl)).toContain(
      "Facture_2026_final_.pdf__",
    );
    expect(response.fileUrl).toContain("Facture_2026_final_.pdf__");
  });

  it("keeps enforcing an extension-based image allowlist for captured files", async () => {
    publicTypebotFindFirstMock.mockResolvedValue(
      buildPublicTypebot([".JPG", ".png", ".jpeg"]),
    );

    const response = await handleGenerateUploadUrl({
      input: {
        sessionId,
        blockId: blockIdFromSession,
        fileName: "captured-image.jpg",
        fileType: "image/jpeg",
      },
      context: { apiOrigin: "http://localhost:3001" },
    });

    expect(
      parseSignedUploadFilePath(response.presignedUrl).endsWith(".jpeg"),
    ).toBe(true);
    await expect(
      handleGenerateUploadUrl({
        input: {
          sessionId,
          blockId: blockIdFromSession,
          fileName: "document.pdf",
          fileType: "application/pdf",
        },
        context: { apiOrigin: "http://localhost:3001" },
      }),
    ).rejects.toThrow("File type application/pdf not allowed");
  });

  it.each([
    ["published", resultIdFromSession],
    ["preview", undefined],
  ])("rejects %s WhatsApp sessions like missing sessions", async (_name, resultId) => {
    const generateUploadUrl = () =>
      handleGenerateUploadUrl({
        input: {
          sessionId: "wa-phone-number-id-33600000000",
          blockId: blockIdFromSession,
          fileName: "file.png",
          fileType: "image/png",
        },
        context: { apiOrigin: "http://localhost:3001" },
      });
    const missingSessionError = {
      code: "BAD_REQUEST",
      message: "Can't find session",
    };

    getSessionMock.mockResolvedValue(null);
    await expect(generateUploadUrl()).rejects.toMatchObject(
      missingSessionError,
    );

    getSessionMock.mockResolvedValue(
      buildSession({ resultId, isWhatsApp: true }),
    );
    await expect(generateUploadUrl()).rejects.toMatchObject(
      missingSessionError,
    );
    expect(publicTypebotFindFirstMock).not.toHaveBeenCalled();

    getSessionMock.mockResolvedValue(buildSession({ resultId }));
    await expect(generateUploadUrl()).resolves.toHaveProperty("presignedUrl");
  });

  it.each([
    ["image/png", undefined],
    ["application/pdf", undefined],
    ["application/rss+xml", "attachment"],
    ["image/png, text/html", "attachment"],
    ["application/json", "attachment"],
  ])("signs an upload of %p with the content disposition %p", async (fileType, contentDisposition) => {
    const response = await handleGenerateUploadUrl({
      input: {
        sessionId,
        blockId: blockIdFromSession,
        fileName: "file",
        fileType,
      },
      context: { apiOrigin: "http://localhost:3001" },
    });

    expect(
      parseSignedUploadPayload(response.presignedUrl).contentDisposition,
    ).toBe(contentDisposition);
  });

  it("fails closed when an enabled allowlist cannot be resolved", async () => {
    publicTypebotFindFirstMock.mockResolvedValue(
      buildPublicTypebot(["image/x-unknown"]),
    );

    await expect(
      handleGenerateUploadUrl({
        input: {
          sessionId,
          blockId: blockIdFromSession,
          fileName: "document.pdf",
          fileType: "application/pdf",
        },
        context: { apiOrigin: "http://localhost:3001" },
      }),
    ).rejects.toThrow("File type application/pdf not allowed");
  });
});

const buildSession = ({
  resultId = resultIdFromSession,
  isWhatsApp = false,
}: {
  resultId?: string;
  isWhatsApp?: boolean;
} = {}) => ({
  state: {
    currentBlockId: blockIdFromSession,
    whatsApp: isWhatsApp
      ? { contact: { name: "Contact", phoneNumber: "33600000000" } }
      : undefined,
    typebotsQueue: [
      {
        resultId,
        typebot: {
          id: typebotIdFromSession,
          ...(resultId ? {} : buildPublicTypebot()),
        },
      },
    ],
  },
});

const buildPublicTypebot = (allowedFileTypes?: string[]) => ({
  version: "5",
  groups: [
    {
      id: "group",
      title: "Group",
      graphCoordinates: { x: 0, y: 0 },
      blocks: [
        {
          id: blockIdFromSession,
          type: InputBlockType.FILE,
          options: {
            visibility: "Private",
            sizeLimit: 5,
            capture: allowedFileTypes ? "environment" : undefined,
            allowedFileTypes: allowedFileTypes
              ? { isEnabled: true, types: allowedFileTypes }
              : undefined,
          },
        },
      ],
    },
  ],
  typebot: {
    workspaceId: workspaceIdFromPublicTypebot,
  },
});

const parseSignedUploadFilePath = (presignedUrl: string) =>
  parseSignedUploadPayload(presignedUrl).filePath;

const parseSignedUploadPayload = (presignedUrl: string) => {
  const token = new URL(presignedUrl).pathname.split("/").at(-1);
  if (!token) throw new Error("Missing upload token");

  const encodedPayload = decodeURIComponent(token).split(".")[0];
  if (!encodedPayload) throw new Error("Missing upload payload");

  return signedUploadPayloadSchema.parse(
    JSON.parse(Buffer.from(encodedPayload, "base64url").toString("utf8")),
  );
};

const signedUploadPayloadSchema = z.object({
  filePath: z.string(),
  contentDisposition: z.string().optional(),
});

const expectedResultPrefix = () =>
  `private/workspaces/${workspaceIdFromPublicTypebot}/typebots/${typebotIdFromSession}/results/${resultIdFromSession}/`;

const expectedCurrentResultPrefix = () =>
  `${expectedResultPrefix()}blocks/${blockIdFromSession}/`;

const expectedPrivateFileUrl = () =>
  `${process.env.NEXTAUTH_URL}/api/typebots/${typebotIdFromSession}/results/${resultIdFromSession}/`;

const expectedCurrentPrivateFileUrl = () =>
  `${expectedPrivateFileUrl()}blocks/${blockIdFromSession}/`;
