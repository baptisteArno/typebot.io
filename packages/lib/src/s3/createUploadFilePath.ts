import { createId } from "../createId";
import { extensionFromMimeType } from "../extensionFromMimeType";

const fallbackUploadFileType = "application/octet-stream";
const fallbackUploadFileExtension = "bin";

// Not in extensionFromMimeType, which also decides the files a bot accepts and
// the links WhatsApp sends as documents.
const extensionFromTextFileType: { [key: string]: string } = {
  "text/csv": "csv",
  "text/plain": "txt",
};

const unsafeUploadFileTypes = new Set([
  "image/svg+xml",
  "text/html",
  "text/xml",
  "application/xml",
  "application/xhtml+xml",
  "application/javascript",
  "application/ecmascript",
  "text/javascript",
  "text/ecmascript",
]);

export const normalizeUploadFileType = (
  fileType: string | undefined,
): string | undefined =>
  fileType?.toLowerCase().split(";")[0]?.trim() || undefined;

export const resolveUploadFileType = (fileType: string | undefined): string =>
  normalizeUploadFileType(fileType) ?? fallbackUploadFileType;

export const isUnsafeUploadFileType = (
  fileType: string | undefined,
): boolean => {
  const normalizedFileType = normalizeUploadFileType(fileType);

  return normalizedFileType
    ? unsafeUploadFileTypes.has(normalizedFileType)
    : false;
};

export const resolveStoredUploadFileType = (fileType: string): string =>
  isUnsafeUploadFileType(fileType) ? fallbackUploadFileType : fileType;

export const createUploadFilePath = ({
  prefix,
  fileType,
}: {
  prefix: string;
  fileType: string;
}): string => `${prefix}/${createUploadFileName(fileType)}`;

export const createUploadSlotFilePath = ({
  prefix,
  fileName,
}: {
  prefix: string;
  fileName: string;
}): string => `${prefix}/${parseUploadPathSegment(fileName)}`;

export const createUploadFileName = (
  fileType: string,
  originalFileName?: string,
): string => {
  const extension =
    extensionFromMimeType[fileType] ??
    extensionFromTextFileType[fileType] ??
    fallbackUploadFileExtension;
  const generatedFileName = `${createId()}.${extension}`;
  const originalNamePrefix = originalFileName
    ? createUploadFileNamePrefix(originalFileName)
    : undefined;

  return originalNamePrefix
    ? `${originalNamePrefix}__${generatedFileName}`
    : generatedFileName;
};

const maxUploadFileNamePrefixLength = 100;

const createUploadFileNamePrefix = (
  originalFileName: string,
): string | undefined => {
  const baseName = originalFileName.split(/[\\/]/).pop() ?? "";
  const prefix = baseName
    .replace(/[^\p{L}\p{N}._-]+/gu, "_")
    .replace(/^[._-]+/, "")
    .slice(0, maxUploadFileNamePrefixLength);

  return prefix.length > 0 ? prefix : undefined;
};

export const parseUploadPathSegment = (pathSegment: string): string => {
  const trimmedPathSegment = pathSegment.trim();

  if (
    !/^[a-zA-Z0-9][a-zA-Z0-9._-]*$/.test(trimmedPathSegment) ||
    trimmedPathSegment === "." ||
    trimmedPathSegment === ".."
  )
    throw new Error("Invalid upload path segment");

  return trimmedPathSegment;
};
