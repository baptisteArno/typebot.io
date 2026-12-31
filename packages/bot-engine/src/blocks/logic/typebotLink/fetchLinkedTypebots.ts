import prisma from "@typebot.io/prisma";
import { isReadableBy } from "@typebot.io/typebot/helpers/isReadableBy";

type Props = {
  isPreview?: boolean;
  typebotIds: string[];
  userId: string | undefined;
};

export const fetchLinkedTypebots = async ({
  userId,
  isPreview,
  typebotIds,
}: Props) => {
  if (!isPreview)
    return prisma.publicTypebot.findMany({
      where: { typebotId: { in: typebotIds } },
    });
  if (!userId) return [];
  return prisma.typebot.findMany({
    where: {
      id: { in: typebotIds },
      ...isReadableBy(userId),
    },
  });
};
