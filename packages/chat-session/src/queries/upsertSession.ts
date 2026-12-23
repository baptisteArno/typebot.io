import prisma from "@typebot.io/prisma";
import type { Prisma } from "@typebot.io/prisma/types";
import type { SessionState } from "../schemas";

export const upsertSession = (
  id: string,
  data: { state: SessionState; isReplying: boolean },
  tx: Prisma.Prisma.TransactionClient = prisma,
) =>
  tx.chatSession.upsert({
    where: { id },
    update: data,
    create: { id, ...data },
  });
