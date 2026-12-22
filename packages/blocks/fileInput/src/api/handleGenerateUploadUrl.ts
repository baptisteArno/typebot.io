import { ORPCError } from "@orpc/server";
import { InputBlockType } from "@typebot.io/blocks-inputs/constants";
import type { FileInputBlock } from "@typebot.io/blocks-inputs/file/schema";
import type { TextInputBlock } from "@typebot.io/blocks-inputs/text/schema";
import { getSession } from "@typebot.io/chat-session/queries/getSession";
import { env } from "@typebot.io/env";
import { getBlockById } from "@typebot.io/groups/helpers/getBlockById";
import { parseGroups } from "@typebot.io/groups/helpers/parseGroups";
import { parseAllowedFileTypesMetadata } from "@typebot.io/lib/extensionFromMimeType";
import {
  createUploadFileName,
  parseUploadPathSegment,
  resolveStoredUploadFileType,
  resolveUploadContentDisposition,
  resolveUploadFileType,
} from "@typebot.io/lib/s3/createUploadFilePath";
import { generateSignedUploadProxyUrl } from "@typebot.io/lib/s3/signedUploadProxy";
import prisma from "@typebot.io/prisma";
import { z } from "zod";
import { getUploadProxyBaseUrl } from "./getUploadProxyBaseUrl";

export const generateUploadUrlInputSchema = z.object({
  sessionId: z.string(),
  blockId: z.string(),
  fileName: z.string(),
  fileType: z.string().optional(),
  fileSize: z.number().optional(),
});

export const handleGenerateUploadUrl = async ({
  input: { sessionId, fileType, fileSize },
  context,
}: {
  input: z.infer<typeof generateUploadUrlInputSchema>;
  context?: { apiOrigin?: string };
}) => {
  if (!env.S3_ENDPOINT || !env.S3_ACCESS_KEY || !env.S3_SECRET_KEY)
    throw new ORPCError("INTERNAL_SERVER_ERROR", {
      message:
        "S3 not properly configured. Missing one of those variables: S3_ENDPOINT, S3_ACCESS_KEY, S3_SECRET_KEY",
    });

  const session = await getSession(sessionId);

  if (!session?.state || session.state.whatsApp)
    throw new ORPCError("BAD_REQUEST", {
      message: "Can't find session",
    });

  const current = session.state.typebotsQueue[0];
  // Linked bots may share their parent's result.
  const typebotId = current.resultId
    ? (session.state.typebotsQueue.findLast(
        (entry) => entry.resultId === current.resultId,
      )?.typebot.id ?? current.typebot.id)
    : current.typebot.id;

  const isPreview = !session.state.typebotsQueue[0].resultId;

  const typebot = session.state.typebotsQueue[0].resultId
    ? await getAndParsePublicTypebot(session.state.typebotsQueue[0].typebot.id)
    : session.state.typebotsQueue[0].typebot;

  if (!typebot?.version)
    throw new ORPCError("BAD_REQUEST", {
      message: "Can't find typebot",
    });

  if (session.state.currentBlockId === undefined)
    throw new ORPCError("BAD_REQUEST", {
      message: "Can't find currentBlockId in session state",
    });

  const currentBlockId = session.state.currentBlockId;

  const { block } = getBlockById(
    currentBlockId,
    parseGroups(typebot.groups, {
      typebotVersion: typebot.version,
    }),
  );

  if (
    !block ||
    (block.type !== InputBlockType.FILE &&
      (block.type !== InputBlockType.TEXT ||
        !block.options?.attachments?.isEnabled) &&
      (block.type !== InputBlockType.TEXT ||
        !block.options?.audioClip?.isEnabled))
  )
    throw new ORPCError("BAD_REQUEST", {
      message: "Current block does not expect file upload",
    });

  const resolvedFileType = resolveUploadFileType(fileType);

  const allowedFileTypesMetadata =
    block.type === InputBlockType.FILE &&
    block.options?.allowedFileTypes &&
    block.options?.allowedFileTypes.types &&
    block.options?.allowedFileTypes.types.length > 0 &&
    block.options?.allowedFileTypes.isEnabled
      ? parseAllowedFileTypesMetadata(block.options.allowedFileTypes.types)
      : undefined;

  if (
    allowedFileTypesMetadata &&
    (!fileType ||
      !allowedFileTypesMetadata.some(
        (metadata) => metadata.mimeType === resolvedFileType,
      ))
  )
    throw new ORPCError("BAD_REQUEST", {
      message: `File type ${resolvedFileType} not allowed`,
    });

  const { visibility, maxFileSize } = parseFileUploadParams(block);

  if (maxFileSize && fileSize && fileSize > maxFileSize * 1024 * 1024)
    throw new ORPCError("BAD_REQUEST", {
      message: `File size exceeds the ${maxFileSize}MB limit`,
    });

  const resultId = session.state.typebotsQueue[0].resultId;
  const uploadFileName = createUploadFileName(resolvedFileType);
  const typebotPathSegment = parseUploadPathSegment(typebotId);
  const blockPathSegment = parseUploadPathSegment(currentBlockId);

  const filePath =
    "workspaceId" in typebot && typebot.workspaceId && resultId
      ? `${visibility === "Private" ? "private" : "public"}/workspaces/${parseUploadPathSegment(
          typebot.workspaceId,
        )}/typebots/${typebotPathSegment}/results/${parseUploadPathSegment(
          resultId,
        )}/blocks/${blockPathSegment}/${uploadFileName}`
      : `public/tmp/${session.state.isTemplatePreview ? "templates" : "typebots"}/${typebotPathSegment}/blocks/${blockPathSegment}/${uploadFileName}`;

  const {
    presignedUrl,
    fileUrl: defaultFileUrl,
    formData,
    maxFileSize: maxFileSizeMB,
  } = generateSignedUploadProxyUrl({
    baseUrl: getUploadProxyBaseUrl(context?.apiOrigin),
    fileType: resolveStoredUploadFileType(resolvedFileType),
    contentDisposition: resolveUploadContentDisposition(resolvedFileType),
    filePath,
    maxFileSize,
  });

  return {
    presignedUrl,
    formData,
    fileType: resolvedFileType,
    maxFileSize: maxFileSizeMB,
    fileUrl:
      visibility === "Private" && !isPreview
        ? `${env.NEXTAUTH_URL}/api/typebots/${typebotId}/results/${resultId}/blocks/${currentBlockId}/${uploadFileName}`
        : defaultFileUrl,
  };
};

const getAndParsePublicTypebot = async (typebotId: string) => {
  const publicTypebot = await prisma.publicTypebot.findFirst({
    where: {
      typebotId,
    },
    select: {
      version: true,
      groups: true,
      typebot: {
        select: {
          workspaceId: true,
        },
      },
    },
  });

  if (!publicTypebot) return null;

  return { ...publicTypebot, workspaceId: publicTypebot.typebot.workspaceId };
};

const parseFileUploadParams = (
  block: FileInputBlock | TextInputBlock,
): { visibility: "Public" | "Private"; maxFileSize: number | undefined } => {
  if (block.type === InputBlockType.FILE) {
    return {
      visibility:
        block.options?.visibility === "Private" ? "Private" : "Public",
      maxFileSize:
        block.options && "sizeLimit" in block.options
          ? block.options.sizeLimit
          : env.NEXT_PUBLIC_BOT_FILE_UPLOAD_MAX_SIZE,
    };
  }

  return {
    visibility:
      block.options?.attachments?.visibility === "Private"
        ? "Private"
        : "Public",
    maxFileSize: env.NEXT_PUBLIC_BOT_FILE_UPLOAD_MAX_SIZE,
  };
};
