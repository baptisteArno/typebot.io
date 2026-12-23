import { normalizeUploadFileType } from "@typebot.io/lib/s3/createUploadFilePath";
import { z } from "zod";

// oRPC drops the headers this schema does not declare.
export const whatsAppMediaResponseSchema = z.object({
  headers: z.object({
    "content-type": z.string(),
    "content-disposition": z.literal("attachment").optional(),
    "cache-control": z.string(),
  }),
  body: z.instanceof(Blob),
});

export const createWhatsAppMediaResponse = ({
  file,
  mimeType,
}: {
  file: Uint8Array;
  mimeType: string;
}): z.infer<typeof whatsAppMediaResponseSchema> => {
  const normalizedMimeType = normalizeUploadFileType(mimeType);
  const inlineMimeType =
    normalizedMimeType && inlineMimeTypes.has(normalizedMimeType)
      ? normalizedMimeType
      : undefined;
  const contentType = inlineMimeType ?? "application/octet-stream";

  return {
    headers: {
      "content-type": contentType,
      "content-disposition": inlineMimeType ? undefined : "attachment",
      "cache-control": "private, max-age=86400",
    },
    // oRPC sends the type of the Blob, not the content-type header above.
    body: new Blob([new Uint8Array(file)], { type: contentType }),
  };
};

const inlineMimeTypes = new Set([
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
