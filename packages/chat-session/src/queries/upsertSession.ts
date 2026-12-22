import prisma from "@typebot.io/prisma";
import { JsonNull } from "@typebot.io/prisma/enum";
import type { Prisma } from "@typebot.io/prisma/types";
import type { ChatSession } from "../schemas";

export const upsertSession = (
  id: string,
  data: Partial<Omit<ChatSession, "id" | "createdAt" | "updatedAt">>,
  tx: Prisma.Prisma.TransactionClient = prisma,
) => {
  return tx.chatSession.upsert({
    where: { id },
    update: data,
    create: {
      ...data,
      id,
      state: data.state ?? JsonNull,
    },
  });
};
