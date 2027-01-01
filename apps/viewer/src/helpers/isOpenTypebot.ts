import type { Prisma } from "@typebot.io/prisma/types";

export const isOpenTypebot = {
  isArchived: false,
  isClosed: false,
  workspace: { isSuspended: false },
} satisfies Prisma.Prisma.TypebotWhereInput;
