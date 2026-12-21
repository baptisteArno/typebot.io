import type { ContinueChatResponse } from "@typebot.io/chat-api/schemas";
import { deleteSession } from "@typebot.io/chat-session/queries/deleteSession";
import { updateSession } from "@typebot.io/chat-session/queries/updateSession";
import { upsertSession } from "@typebot.io/chat-session/queries/upsertSession";
import type { ChatSession } from "@typebot.io/chat-session/schemas";
import prisma from "@typebot.io/prisma";
import type { Prisma } from "@typebot.io/prisma/types";
import type { SetVariableHistoryItem } from "@typebot.io/variables/schemas";
import { upsertResult } from "./queries/upsertResult";

type Props = {
  session: Pick<ChatSession, "state"> & { id?: string };
  input: ContinueChatResponse["input"];
  logs: ContinueChatResponse["logs"];
  clientSideActions: ContinueChatResponse["clientSideActions"];
  visitedEdges: Prisma.VisitedEdge[];
  setVariableHistory: SetVariableHistoryItem[];
  isWaitingForExternalEvent?: boolean;
  initialSessionId?: string;
  sessionId: {
    type: "existing" | "new" | "newPreview";
    id: string;
  };
};

export const saveStateToDatabase = async ({
  sessionId,
  session: { state },
  input,
  logs,
  clientSideActions,
  visitedEdges,
  setVariableHistory,
  isWaitingForExternalEvent,
}: Props) => {
  const containsSetVariableClientSideAction = clientSideActions?.some(
    (action) => action.expectsDedicatedReply,
  );

  const isCompleted = Boolean(
    !input &&
      !containsSetVariableClientSideAction &&
      !isWaitingForExternalEvent,
  );

  const resultId = state.typebotsQueue[0].resultId;

  const saveExistingSession = (tx: Prisma.Prisma.TransactionClient) => {
    if (isCompleted && resultId) return deleteSession(sessionId.id, tx);
    return updateSession(
      {
        id: sessionId.id,
        state,
        isReplying: isWaitingForExternalEvent ?? false,
      },
      tx,
    );
  };

  const session =
    sessionId.type === "existing"
      ? { state, id: sessionId.id }
      : sessionId.type === "newPreview"
        ? await prisma.chatSession.create({
            data: {
              id: sessionId.id,
              state,
              isReplying: isWaitingForExternalEvent ?? false,
            },
          })
        : await upsertSession(sessionId.id, {
            state,
            isReplying: isWaitingForExternalEvent ?? false,
          });

  if (!resultId) {
    if (sessionId.type === "existing") await saveExistingSession(prisma);
    return session;
  }

  const answers = state.typebotsQueue[0].answers;

  await prisma.$transaction(async (tx) => {
    if (sessionId.type === "existing") await saveExistingSession(tx);
    await upsertResult(
      {
        resultId,
        typebot: state.typebotsQueue[0].typebot,
        isCompleted: Boolean(
          !input && !containsSetVariableClientSideAction && answers.length > 0,
        ),
        hasStarted: answers.length > 0,
        lastChatSessionId: session.id,
        logs,
        visitedEdges,
        setVariableHistory,
      },
      tx,
    );
  });

  return session;
};
