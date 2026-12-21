import prisma from "@typebot.io/prisma";

import type { Prisma } from "@typebot.io/prisma/types";

export const deleteSession = (
  id: string,
  tx: Prisma.Prisma.TransactionClient = prisma,
) =>
  tx.chatSession.deleteMany({
    where: {
      id,
    },
  });
