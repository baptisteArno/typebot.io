import prisma from "@typebot.io/prisma";
import { isReadableBy } from "@typebot.io/typebot/helpers/isReadableBy";

type Props = {
  id: string;
  userId?: string;
};

export const findTypebot = ({ id, userId }: Props) =>
  prisma.typebot.findFirst({
    // Only E2E tests start a preview without a user.
    where: { id, ...(userId ? isReadableBy(userId) : {}) },
    select: {
      version: true,
      id: true,
      groups: true,
      events: true,
      edges: true,
      settings: true,
      theme: true,
      variables: true,
      isArchived: true,
      updatedAt: true,
      workspaceId: true,
    },
  });
