import prisma from "@typebot.io/prisma";
import { JsonNull } from "@typebot.io/prisma/enum";
import type { Prisma } from "@typebot.io/prisma/types";
import type { ChatSession, SessionState } from "../schemas";

export const upsertSession = (
  id: string,
  data: Partial<Pick<ChatSession, "isReplying">> & {
    state?: SessionState | null;
  },
  tx: Prisma.Prisma.TransactionClient = prisma,
) => {
  const state = data.state === null ? JsonNull : data.state;
  return tx.chatSession.upsert({
    where: { id },
    update: { ...data, state },
    create: {
      ...data,
      id,
      state: state ?? JsonNull,
    },
  });
};
