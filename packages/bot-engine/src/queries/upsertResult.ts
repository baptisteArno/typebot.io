import { ORPCError } from "@orpc/server";
import type { ContinueChatResponse } from "@typebot.io/chat-api/schemas";
import type { TypebotInSession } from "@typebot.io/chat-session/schemas";
import {
  JsonNull,
  PrismaClientKnownRequestError,
} from "@typebot.io/prisma/enum";
import type { Prisma } from "@typebot.io/prisma/types";
import { filterNonSessionVariablesWithValues } from "@typebot.io/variables/filterVariablesWithValues";
import type { SetVariableHistoryItem } from "@typebot.io/variables/schemas";
import { shortenLogDetails } from "../logs/helpers/shortenLogDetails";
import { withResultWrite } from "./withResultWrite";

type Props = {
  resultId: string;
  typebot: TypebotInSession;
  hasStarted: boolean;
  isCompleted: boolean;
  lastChatSessionId?: string;
  logs?: ContinueChatResponse["logs"];
  visitedEdges?: Prisma.VisitedEdge[];
  setVariableHistory?: SetVariableHistoryItem[];
};
export const upsertResult = (
  {
    resultId,
    typebot,
    hasStarted,
    isCompleted,
    lastChatSessionId,
    logs,
    visitedEdges,
    setVariableHistory,
  }: Props,
  transaction?: Prisma.Prisma.TransactionClient,
) => {
  const variablesWithValue = filterNonSessionVariablesWithValues(
    typebot.variables,
  );
  const logsToCreate =
    logs && logs.length > 0
      ? {
          createMany: {
            data: logs.map((log) => ({
              ...log,
              details: shortenLogDetails(log.details),
              status: log.status ?? "error",
            })),
            skipDuplicates: true,
          },
        }
      : undefined;

  const setVariableHistoryToCreate =
    setVariableHistory && setVariableHistory.length > 0
      ? ({
          createMany: {
            data: setVariableHistory.map((item) => ({
              ...item,
              value: item.value === null ? JsonNull : item.value,
              resultId: undefined,
            })),
            skipDuplicates: true,
          },
        } as Prisma.Prisma.SetVariableHistoryItemUpdateManyWithoutResultNestedInput)
      : undefined;

  const visitedEdgesToCreate =
    visitedEdges && visitedEdges.length > 0
      ? {
          createMany: {
            data: visitedEdges.map((edge) => ({
              ...edge,
              resultId: undefined,
            })),
            skipDuplicates: true,
          },
        }
      : undefined;

  return withResultWrite(
    { typebotId: typebot.id },
    (tx) =>
      tx.result
        .upsert({
          where: {
            id: resultId,
            OR: [{ isArchived: false }, { isArchived: null }],
          },
          update: {
            isCompleted: isCompleted ? true : undefined,
            hasStarted,
            variables: variablesWithValue,
            lastChatSessionId,
            logs: logsToCreate,
            setVariableHistory: setVariableHistoryToCreate,
            edges: visitedEdgesToCreate,
          },
          create: {
            id: resultId,
            typebotId: typebot.id,
            isCompleted,
            hasStarted,
            variables: variablesWithValue,
            lastChatSessionId,
            logs: logsToCreate,
            setVariableHistory: setVariableHistoryToCreate,
            edges: visitedEdgesToCreate,
          },
          select: { id: true },
        })
        .catch((error: unknown) => {
          if (
            error instanceof PrismaClientKnownRequestError &&
            error.code === "P2002"
          )
            throw new ORPCError("NOT_FOUND", { message: "Session not found." });
          throw error;
        }),
    transaction,
  );
};
