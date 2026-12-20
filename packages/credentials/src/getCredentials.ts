import prisma from "@typebot.io/prisma";

export const getCredentials = async (
  credentialsId: string,
  workspaceId: string | undefined,
) => {
  if (!workspaceId) return null;
  const credentials = await prisma.credentials.findUnique({
    where: { id: credentialsId, workspaceId },
    select: {
      id: true,
      type: true,
      refreshReservationId: true,
      iv: true,
      data: true,
      workspaceId: true,
    },
  });
  if (
    credentials?.id !== credentialsId ||
    credentials.workspaceId !== workspaceId
  ) {
    return null;
  }
  return credentials;
};
