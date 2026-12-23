import { normalizeUploadFileType } from "./createUploadFilePath";

export const resolveInlineFileType = (
  fileType: string | undefined,
): string | undefined => {
  const normalizedFileType = normalizeUploadFileType(fileType);

  return normalizedFileType && inlineFileTypes.has(normalizedFileType)
    ? normalizedFileType
    : undefined;
};

const inlineFileTypes = new Set([
  "application/pdf",
  "audio/aac",
  "audio/amr",
  "audio/mp3",
  "audio/mp4",
  "audio/mpeg",
  "audio/ogg",
  "audio/opus",
  "audio/wav",
  "audio/wave",
  "audio/webm",
  "image/avif",
  "image/bmp",
  "image/gif",
  "image/heic",
  "image/heif",
  "image/jpeg",
  "image/jpg",
  "image/png",
  "image/tiff",
  "image/webp",
  "video/3gpp",
  "video/mp4",
  "video/mpeg",
  "video/ogg",
  "video/quicktime",
  "video/webm",
]);
