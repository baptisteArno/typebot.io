import prisma from "@typebot.io/prisma";
import type { Prisma } from "@typebot.io/prisma/types";
import type { SessionState } from "../schemas";

type Props = {
  id: string;
  state: SessionState;
  isReplying: boolean | undefined;
};

export const updateSession = (
  { id, state, isReplying }: Props,
  tx: Prisma.Prisma.TransactionClient = prisma,
) => {
  return tx.chatSession.updateMany({
    where: { id },
    data: {
      state,
      isReplying,
    },
  });
};
