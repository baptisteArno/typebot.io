import { env } from "@typebot.io/env";
import { initClient } from "@typebot.io/lib/s3/initClient";
import { isFileDeletionOnHold } from "@typebot.io/lib/s3/isFileDeletionOnHold";
import { SignedUploadProxyError } from "@typebot.io/lib/s3/signedUploadProxy";
import prisma from "@typebot.io/prisma";
import { hasFileDeletionSchema } from "@typebot.io/prisma/hasFileDeletionSchema";

// A signed PUT may arrive after deletion or finish while cleanup is running.
// Never hold a database lock for the duration of a client upload.
export const withUploadOwner = async <A>(
  key: string,
  upload: () => Promise<A>,
) => {
  const match =
    /^(?:public|private)\/(?:tmp\/)?workspaces\/([^/]+)\/typebots\/([^/]+)\/(?:results\/([^/]+)\/)?/.exec(
      key,
    );
  const preview = /^public\/tmp\/typebots\/([^/]+)\//.exec(key);
  if (!match && !preview) return upload();
  const [, workspaceId, botId, resultId] = match ?? [];
  const typebotId = botId ?? preview?.[1];
  if (!typebotId) throw invalidOwner();

  const activeWorkspace = async () => {
    const bot = await prisma.typebot.findUnique({
      where: {
        id: typebotId,
        isArchived: false,
        workspace: { isSuspended: false },
      },
      select: {
        id: true,
        workspaceId: true,
        results: resultId
          ? {
              where: {
                id: resultId,
                OR: [{ isArchived: false }, { isArchived: null }],
              },
              select: { id: true },
            }
          : false,
      },
    });
    if (
      bot?.id !== typebotId ||
      (workspaceId && workspaceId !== bot.workspaceId) ||
      (resultId && bot.results?.[0]?.id !== resultId)
    )
      return;
    return bot.workspaceId;
  };

  // Preview keys omit the workspace. Keep its verified ID across the upload.
  const owner = await activeWorkspace();
  if (!owner) throw invalidOwner();
  const result = await upload();
  if (!(await activeWorkspace())) {
    if (!isFileDeletionOnHold(owner) && (await hasFileDeletionSchema()))
      await initClient().removeObject(env.S3_BUCKET, key);
    throw invalidOwner();
  }
  return result;
};

const invalidOwner = () =>
  new SignedUploadProxyError("Upload is no longer available", 403);
