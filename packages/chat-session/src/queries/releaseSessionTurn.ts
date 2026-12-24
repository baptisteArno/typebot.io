import prisma from "@typebot.io/prisma";

export const releaseSessionTurn = ({
  id,
  claimedCreatedAt,
}: {
  id: string;
  claimedCreatedAt: Date;
}) =>
  prisma.chatSession.updateMany({
    where: { id, createdAt: claimedCreatedAt },
    data: { isReplying: false },
  });
