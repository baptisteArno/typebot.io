import type { Readable } from "node:stream";
import { env } from "@typebot.io/env";
import {
  resolveStoredUploadFileType,
  resolveUploadFileType,
} from "./createUploadFilePath";
import { initClient } from "./initClient";
import { parseS3PublicBaseUrl } from "./parseS3PublicBaseUrl";
import { resolveInlineFileType } from "./resolveInlineFileType";

type Props = {
  key: string;
  file: Buffer | Readable;
  mimeType: string;
  visibility?: "public" | "private";
};

export const uploadFileToBucket = async ({
  key,
  file,
  mimeType,
  visibility = "public",
}: Props): Promise<string> => {
  const minioClient = initClient();

  await minioClient.putObject(env.S3_BUCKET, `${visibility}/${key}`, file, {
    ...resolveContentHeaders(mimeType),
    "Cache-Control":
      key.startsWith("tmp/") || key.includes("/results/")
        ? "no-store"
        : "public, max-age=86400",
  });

  if (visibility === "public") return `${parseS3PublicBaseUrl()}/public/${key}`;
  return `${env.NEXTAUTH_URL}/api/s3/private/${key}`;
};

const resolveContentHeaders = (mimeType: string) => {
  const inlineFileType = resolveInlineFileType(mimeType);
  if (inlineFileType) return { "Content-Type": inlineFileType };

  return {
    "Content-Type": resolveStoredUploadFileType(
      resolveUploadFileType(mimeType),
    ),
    "Content-Disposition": "attachment",
  };
};
