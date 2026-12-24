import { getSession } from "@typebot.io/chat-session/queries/getSession";
import { isDefined } from "@typebot.io/lib/utils";
import prisma from "@typebot.io/prisma";

type Props = {
  workspaceId: string;
  credentialsId: string;
  phoneNumberId: string;
  from: string;
};

/**
 * Holds the connection ID because several connections can declare the same phone
 * number.
 */
export const getWhatsAppProductionSessionId = async ({
  workspaceId,
  credentialsId,
  phoneNumberId,
  from,
}: Props) => {
  const sessionId = `whatsapp-${credentialsId}-${phoneNumberId}-${from}`;
  const existingSession = await prisma.chatSession.findUnique({
    where: { id: sessionId },
    select: { id: true },
  });
  if (existingSession) return sessionId;

  const formerSessionId = `wa-${phoneNumberId}-${from}`;
  return (await isOngoingSessionOfConnection(formerSessionId, {
    workspaceId,
    credentialsId,
  }))
    ? formerSessionId
    : sessionId;
};

/**
 * Conversations started before session IDs held the connection ID go on under
 * their former ID until they end or expire, at most 48 hours after their last
 * message.
 */
const isOngoingSessionOfConnection = async (
  formerSessionId: string,
  { workspaceId, credentialsId }: Pick<Props, "workspaceId" | "credentialsId">,
) => {
  const session = await getSession(formerSessionId);
  // Linked bots are queued before the bot the connection started.
  const startedTypebotId = session?.state?.typebotsQueue.at(-1)?.typebot.id;
  if (
    !session?.state ||
    !startedTypebotId ||
    !isDefined(session.state.expiryTimeout) ||
    session.updatedAt.getTime() + session.state.expiryTimeout < Date.now()
  )
    return false;
  const startedTypebot = await prisma.typebot.findFirst({
    where: {
      id: startedTypebotId,
      workspaceId,
      whatsAppCredentialsId: credentialsId,
    },
    select: { id: true },
  });
  return isDefined(startedTypebot);
};
