import { ORPCError } from "@orpc/server";
import { BubbleBlockType } from "@typebot.io/blocks-bubbles/constants";
import { getSession } from "@typebot.io/chat-session/queries/getSession";
import { restartSession } from "@typebot.io/chat-session/queries/restartSession";
import { createId } from "@typebot.io/lib/createId";
import { isDefined } from "@typebot.io/lib/utils";
import { withSessionStore } from "@typebot.io/runtime-session-store";
import type { z } from "zod";
import { continueBotFlow } from "../../continueBotFlow";
import { assertOriginIsAllowed } from "../../helpers/assertOriginIsAllowed";
import type { RequestHost } from "../../helpers/isRequestOnViewerHost";
import { filterPotentiallySensitiveLogs } from "../../logs/filterPotentiallySensitiveLogs";
import { parseDynamicTheme } from "../../parseDynamicTheme";
import { saveStateToDatabase } from "../../saveStateToDatabase";
import type { sendMessageInputSchema } from "../../schemas/legacy/schema";
import { startSession } from "../../startSession";

type Context = {
  user: { id: string } | null;
  origin?: string;
  iframeReferrerOrigin?: string;
  requestHost?: RequestHost;
};

export const handleSendMessageV1 = async ({
  input: { sessionId, message, startParams, clientLogs },
  context: { user, origin, iframeReferrerOrigin, requestHost },
}: {
  input: z.infer<typeof sendMessageInputSchema>;
  context: Context;
}) => {
  const session = sessionId ? await getSession(sessionId) : null;
  if (session?.state?.whatsApp)
    throw new ORPCError("NOT_FOUND", {
      message: "Session not found.",
    });

  const newSessionId =
    !session?.state && startParams?.isPreview
      ? createId()
      : (sessionId ?? createId());

  const isSessionExpired =
    session?.state &&
    isDefined(session.state.expiryTimeout) &&
    session.updatedAt.getTime() + session.state.expiryTimeout < Date.now();

  if (isSessionExpired)
    throw new ORPCError("NOT_FOUND", {
      message: "Session expired. You need to start a new session.",
    });

  return withSessionStore(newSessionId, async (sessionStore) => {
    if (!session?.state) {
      if (!startParams)
        throw new ORPCError("BAD_REQUEST", {
          message: "Missing startParams",
        });
      const {
        typebot,
        messages,
        input,
        resultId,
        dynamicTheme,
        logs,
        clientSideActions,
        newSessionState,
        visitedEdges,
        setVariableHistory,
      } = await startSession({
        sessionStore,
        version: 1,
        startParams: startParams.isPreview
          ? {
              type: "preview",
              isOnlyRegistering: startParams.isOnlyRegistering ?? false,
              isStreamEnabled: startParams.isStreamEnabled ?? false,
              startFrom:
                "startGroupId" in startParams && startParams.startGroupId
                  ? {
                      type: "group",
                      groupId: startParams.startGroupId,
                    }
                  : "startEventId" in startParams && startParams.startEventId
                    ? {
                        type: "event",
                        eventId: startParams.startEventId,
                      }
                    : undefined,
              typebotId: startParams.typebot,
              message: message ? { type: "text", text: message } : undefined,
              userId: user?.id,
              textBubbleContentFormat: "richText",
            }
          : {
              type: "live",
              requestHost,
              isOnlyRegistering: startParams.isOnlyRegistering ?? false,
              isStreamEnabled: startParams.isStreamEnabled ?? false,
              publicId: startParams.typebot,
              prefilledVariables: startParams.prefilledVariables,
              resultId: startParams.resultId,
              message: message ? { type: "text", text: message } : undefined,
              textBubbleContentFormat: "richText",
            },
      });

      if (startParams.isPreview) {
        assertOriginIsAllowed(origin, {
          allowedOrigins: newSessionState.allowedOrigins,
          iframeReferrerOrigin,
        });
      }

      const allLogs = clientLogs ? [...(logs ?? []), ...clientLogs] : logs;

      const savedSession = startParams?.isOnlyRegistering
        ? await restartSession({
            state: newSessionState,
          })
        : await saveStateToDatabase({
            sessionId: {
              type: startParams.isPreview ? "newPreview" : "new",
              id: newSessionId,
            },
            session: {
              state: newSessionState,
            },
            input,
            logs: allLogs,
            clientSideActions,
            visitedEdges,
            isWaitingForExternalEvent: messages.some(
              (message) =>
                message.type === "custom-embed" ||
                (message.type === BubbleBlockType.EMBED &&
                  message.content.waitForEvent?.isEnabled),
            ),
            setVariableHistory,
          });

      return {
        sessionId: savedSession.id,
        typebot: typebot
          ? {
              id: typebot.id,
              theme: typebot.theme,
              settings: {
                ...typebot.settings,
                metadata: {
                  customHeadCode: clientSideActions?.find(
                    (action) => action.type === "startPropsToInject",
                  )?.startPropsToInject.customHeadCode,
                },
              },
            }
          : undefined,
        messages,
        input,
        resultId,
        dynamicTheme,
        logs: startParams.isPreview
          ? logs
          : logs?.filter(filterPotentiallySensitiveLogs),
        clientSideActions,
      };
    }
    assertOriginIsAllowed(origin, {
      allowedOrigins: session.state.allowedOrigins,
      iframeReferrerOrigin,
    });

    const {
      messages,
      input,
      clientSideActions,
      newSessionState,
      logs,
      lastMessageNewFormat,
      visitedEdges,
      setVariableHistory,
    } = await continueBotFlow(
      message ? { type: "text", text: message } : undefined,
      {
        sessionId: session.id,
        version: 1,
        state: session.state,
        textBubbleContentFormat: "richText",
        sessionStore,
      },
    );

    const allLogs = clientLogs ? [...(logs ?? []), ...clientLogs] : logs;

    if (newSessionState)
      await saveStateToDatabase({
        sessionId: {
          type: "existing",
          id: newSessionId,
        },
        session: {
          state: newSessionState,
        },
        input,
        logs: allLogs,
        clientSideActions,
        visitedEdges,
        isWaitingForExternalEvent: messages.some(
          (message) =>
            message.type === "custom-embed" ||
            (message.type === BubbleBlockType.EMBED &&
              message.content.waitForEvent?.isEnabled),
        ),
        setVariableHistory,
      });

    const dynamicTheme = parseDynamicTheme({
      state: newSessionState,
      sessionStore,
    });

    return {
      messages,
      input,
      clientSideActions,
      dynamicTheme,
      logs: newSessionState.typebotsQueue[0].resultId
        ? logs?.filter(filterPotentiallySensitiveLogs)
        : logs,
      lastMessageNewFormat,
    };
  });
};
