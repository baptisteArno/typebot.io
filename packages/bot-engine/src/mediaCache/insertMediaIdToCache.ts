import prisma from "@typebot.io/prisma";
import type { ChatProvider } from "@typebot.io/prisma/enum";
import type { Prisma } from "@typebot.io/prisma/types";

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
}: Params) => {
  const insert = (tx: Prisma.Prisma.TransactionClient) =>
    tx.runtimeMediaIdCache.upsert({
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

  if (!process.env.DATABASE_URL?.startsWith("mysql://")) return insert(prisma);
  // An upload can finish after the publication was revoked. MySQL has no
  // foreign key to stop that upload from recreating an orphaned cache row.
  return prisma.$transaction(async (tx) => {
    const published = await tx.$queryRaw<{ id: string }[]>`
      SELECT p.id FROM PublicTypebot p
      JOIN Typebot t ON t.id = p.typebotId JOIN Workspace w ON w.id = t.workspaceId
      WHERE p.id = ${publicTypebotId} AND w.isSuspended = false FOR SHARE
    `;
    if (published.length) return insert(tx);
  });
};
