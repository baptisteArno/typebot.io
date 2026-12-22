import { env } from "@typebot.io/env";
import { CopyConditions } from "minio";
import { initClient } from "./initClient";
import { isS3Configured } from "./isS3Configured";

export const copyObjects = async (
  filesToCopy: { oldName: string; newName: string }[],
  withOwner: <A>(name: string, upload: () => Promise<A>) => Promise<A>,
) => {
  if (filesToCopy.length === 0 || !isS3Configured()) return;

  const minioClient = initClient();

  const conds = new CopyConditions();
  return Promise.all(
    filesToCopy.map((fileToCopy) =>
      withOwner(fileToCopy.newName, () =>
        minioClient.copyObject(
          env.S3_BUCKET,
          fileToCopy.newName,
          `${env.S3_BUCKET}/${fileToCopy.oldName}`,
          conds,
        ),
      ),
    ),
  );
};
