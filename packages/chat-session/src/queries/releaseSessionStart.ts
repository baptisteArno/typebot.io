import prisma from "@typebot.io/prisma";

export const releaseSessionStart = ({
  id,
  claimedCreatedAt,
}: {
  id: string;
  claimedCreatedAt: Date;
}) =>
  prisma.chatSession.deleteMany({
    where: { id, createdAt: claimedCreatedAt },
  });
