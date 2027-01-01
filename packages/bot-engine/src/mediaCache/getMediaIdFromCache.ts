import prisma from "@typebot.io/prisma";
import type { ChatProvider } from "@typebot.io/prisma/enum";

type Params = {
  fileHash: string;
  provider: ChatProvider;
  publicTypebotId: string;
};

export const getMediaIdFromCache = async ({
  fileHash,
  provider,
  publicTypebotId,
}: Params) => {
  const { mediaId, expiresAt } =
    (await prisma.runtimeMediaIdCache.findUnique({
      where: {
        publicTypebotId_provider_fileHash: {
          publicTypebotId,
          provider,
          fileHash,
        },
      },
      select: {
        mediaId: true,
        expiresAt: true,
      },
    })) ?? {};

  if (expiresAt && expiresAt < new Date()) return;

  return mediaId;
};
