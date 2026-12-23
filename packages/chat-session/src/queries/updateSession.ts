import prisma from "@typebot.io/prisma";
import type { Prisma } from "@typebot.io/prisma/types";
import type { SessionState } from "../schemas";

type Props = {
  id: string;
  expectedCreatedAt?: Date;
  state: SessionState;
  isReplying: boolean | undefined;
};

export const updateSession = (
  { id, expectedCreatedAt, state, isReplying }: Props,
  tx: Prisma.Prisma.TransactionClient = prisma,
) => {
  return tx.chatSession.updateMany({
    where: { id, createdAt: expectedCreatedAt },
    data: {
      state,
      isReplying,
    },
  });
};
