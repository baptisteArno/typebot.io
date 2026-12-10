import { env } from "@typebot.io/env";
import { parseUploadPathSegment } from "./createUploadFilePath";
import { initClient } from "./initClient";
import { isS3Configured } from "./isS3Configured";

type TypebotUploadsLocation = { workspaceId: string; typebotId: string };

// `source` must come from a typebot the caller has already been authorized to
// read: every object listed under it is copied to `target`.
export const replaceTypebotUploadUrlsWithNewIds = async <T>({
  typebot,
  source,
  target,
}: {
  typebot: T;
  source: TypebotUploadsLocation | undefined;
  target: TypebotUploadsLocation;
}): Promise<{
  typebot: T;
  filesToCopy: { oldName: string; newName: string }[];
}> => {
  if (!source || !isS3Configured())
    return {
      typebot,
      filesToCopy: [],
    };
  const sourcePrefix = getTypebotUploadsPrefix(source);
  const targetPrefix = getTypebotUploadsPrefix(target);
  let stringifiedTypebot = JSON.stringify(typebot);
  const minioClient = initClient();

  const objectsStream = minioClient.listObjectsV2(env.S3_BUCKET, sourcePrefix);

  const filesToCopy: { oldName: string; newName: string }[] = [];
  const addFileToCopy = (oldName: string) => {
    const newName = `${targetPrefix}${oldName.slice(sourcePrefix.length)}`;
    filesToCopy.push({ oldName, newName });
    stringifiedTypebot = stringifiedTypebot.replaceAll(oldName, newName);
  };
  for await (const obj of objectsStream) {
    if (!obj) continue;
    if ("prefix" in obj) {
      // Only bot assets are copied: other folders, like respondent uploads
      // under `results/`, stay with the source bot.
      if (!obj.prefix.endsWith("blocks/")) continue;
      const blocksStream = minioClient.listObjectsV2(
        env.S3_BUCKET,
        obj.prefix,
        true,
      );
      for await (const blockObj of blocksStream) {
        if (!blockObj.name) continue;
        addFileToCopy(blockObj.name);
      }
      continue;
    }
    if (!obj.name) continue;
    addFileToCopy(obj.name);
  }

  return {
    typebot: JSON.parse(stringifiedTypebot),
    filesToCopy,
  };
};

const getTypebotUploadsPrefix = ({
  workspaceId,
  typebotId,
}: TypebotUploadsLocation) =>
  `public/workspaces/${parseUploadPathSegment(workspaceId)}/typebots/${parseUploadPathSegment(typebotId)}/`;
