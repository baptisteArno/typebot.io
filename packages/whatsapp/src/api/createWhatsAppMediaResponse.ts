import { resolveInlineFileType } from "@typebot.io/lib/s3/resolveInlineFileType";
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
  const inlineMimeType = resolveInlineFileType(mimeType);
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
