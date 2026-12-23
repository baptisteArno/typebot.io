import type { ContinueChatResponse } from "@typebot.io/chat-api/schemas";
import { deleteSession } from "@typebot.io/chat-session/queries/deleteSession";
import { updateSession } from "@typebot.io/chat-session/queries/updateSession";
import { upsertSession } from "@typebot.io/chat-session/queries/upsertSession";
import type { ChatSession } from "@typebot.io/chat-session/schemas";
import prisma from "@typebot.io/prisma";
import { retryTransaction } from "@typebot.io/prisma/retryTransaction";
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
    expectedCreatedAt?: Date;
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
        expectedCreatedAt: sessionId.expectedCreatedAt,
        state,
        isReplying: isWaitingForExternalEvent ?? false,
      },
      tx,
    );
  };

  const saveSession = async (tx: Prisma.Prisma.TransactionClient) => {
    if (sessionId.type === "existing") {
      await saveExistingSession(tx);
      return { state, id: sessionId.id };
    }
    const data = { state, isReplying: isWaitingForExternalEvent ?? false };
    if (sessionId.type === "newPreview")
      return tx.chatSession.create({ data: { id: sessionId.id, ...data } });
    return upsertSession(sessionId.id, data, tx);
  };

  if (!resultId) return saveSession(prisma);

  const answers = state.typebotsQueue[0].answers;

  // Deletion also locks the workspace and result before the chat session.
  return retryTransaction(() =>
    prisma.$transaction(async (tx) => {
      await upsertResult(
        {
          resultId,
          typebot: state.typebotsQueue[0].typebot,
          isCompleted: Boolean(
            !input &&
              !containsSetVariableClientSideAction &&
              answers.length > 0,
          ),
          hasStarted: answers.length > 0,
          lastChatSessionId: sessionId.id,
          logs,
          visitedEdges,
          setVariableHistory,
        },
        tx,
      );
      return saveSession(tx);
    }),
  );
};
