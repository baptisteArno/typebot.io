import prisma from "@typebot.io/prisma";
import { JsonNull } from "@typebot.io/prisma/enum";

/**
 * Empties the session for the only caller allowed to start it: among parallel
 * callers that read the same stored session, or none, a single one gets the new
 * `createdAt`.
 */
export const claimSessionStart = async ({
  id,
  storedCreatedAt,
}: {
  id: string;
  storedCreatedAt: Date | undefined;
}) => {
  const emptySession = {
    createdAt: new Date(),
    state: JsonNull,
    isReplying: true,
  };
  const { count } = storedCreatedAt
    ? await prisma.chatSession.updateMany({
        where: { id, createdAt: storedCreatedAt },
        data: emptySession,
      })
    : await prisma.chatSession.createMany({
        data: { id, ...emptySession },
        skipDuplicates: true,
      });
  return count === 1 ? emptySession.createdAt : undefined;
};
