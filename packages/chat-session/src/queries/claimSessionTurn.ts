import prisma from "@typebot.io/prisma";

/**
 * Lets a single caller answer the state it read: among parallel callers that
 * read the same `createdAt`, only one gets the new one. A caller that read the
 * session before another turn answered it gets nothing either.
 */
export const claimSessionTurn = async ({
  id,
  storedCreatedAt,
}: {
  id: string;
  storedCreatedAt: Date;
}) => {
  const createdAt = new Date();
  const { count } = await prisma.chatSession.updateMany({
    where: { id, createdAt: storedCreatedAt },
    data: { createdAt, isReplying: true },
  });
  return count === 1 ? createdAt : undefined;
};
