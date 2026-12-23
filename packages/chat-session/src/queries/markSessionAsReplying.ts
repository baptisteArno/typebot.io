import prisma from "@typebot.io/prisma";

export const markSessionAsReplying = async ({
  id,
  expectedCreatedAt,
}: {
  id: string;
  expectedCreatedAt: Date;
}) => {
  const { count } = await prisma.chatSession.updateMany({
    where: { id, createdAt: expectedCreatedAt },
    data: { isReplying: true },
  });
  return { isSessionReplaced: count === 0 };
};
