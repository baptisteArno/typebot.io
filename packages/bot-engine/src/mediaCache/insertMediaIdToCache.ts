import prisma from "@typebot.io/prisma";
import type { ChatProvider } from "@typebot.io/prisma/enum";

type Params = {
  fileHash: string;
  mediaId: string;
  provider: ChatProvider;
  expiresAt?: Date;
  publicTypebotId: string;
};

export const insertMediaIdToCache = async ({
  fileHash,
  mediaId,
  provider,
  expiresAt,
  publicTypebotId,
}: Params) =>
  prisma.runtimeMediaIdCache.upsert({
    where: {
      publicTypebotId_provider_fileHash: {
        publicTypebotId,
        provider,
        fileHash,
      },
    },
    create: {
      provider,
      fileHash,
      mediaId,
      expiresAt,
      publicTypebotId,
    },
    update: {
      mediaId,
      expiresAt,
    },
  });
