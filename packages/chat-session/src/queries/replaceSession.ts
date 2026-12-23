import prisma from "@typebot.io/prisma";
import { JsonNull } from "@typebot.io/prisma/enum";

/**
 * Empties the session, whoever started it. The new `createdAt` tells it apart
 * from the one it replaces, which a running turn may still try to save.
 */
export const replaceSession = async (id: string) => {
  const emptySession = {
    createdAt: new Date(),
    state: JsonNull,
    isReplying: true,
  };
  await prisma.chatSession.upsert({
    where: { id },
    update: emptySession,
    create: { id, ...emptySession },
  });
  return { createdAt: emptySession.createdAt };
};
