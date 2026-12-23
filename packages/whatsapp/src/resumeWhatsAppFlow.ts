import { continueBotFlow } from "@typebot.io/bot-engine/continueBotFlow";
import { saveStateToDatabase } from "@typebot.io/bot-engine/saveStateToDatabase";
import type { Message } from "@typebot.io/chat-api/schemas";
import { getSession } from "@typebot.io/chat-session/queries/getSession";
import { upsertSession } from "@typebot.io/chat-session/queries/upsertSession";
import type { SessionState } from "@typebot.io/chat-session/schemas";
import { decrypt } from "@typebot.io/credentials/decrypt";
import { getCredentials } from "@typebot.io/credentials/getCredentials";
import type { WhatsAppCredentials } from "@typebot.io/credentials/schemas";
import { env } from "@typebot.io/env";
import { getBlockById } from "@typebot.io/groups/helpers/getBlockById";
import redis from "@typebot.io/lib/redis";
import { isDefined } from "@typebot.io/lib/utils";
import {
  type SessionStore,
  withSessionStore,
} from "@typebot.io/runtime-session-store";
import { convertWhatsAppMessageToTypebotMessage } from "./convertWhatsAppMessageToTypebotMessage";
import { findPublicTypebotToStart } from "./findPublicTypebotToStart";
import type {
  WhatsAppIncomingMessage,
  WhatsAppMessageReferral,
} from "./schemas";
import { sendChatReplyToWhatsApp } from "./sendChatReplyToWhatsApp";
import { sendWhatsAppTypingIndicator } from "./sendWhatsAppTypingIndicator";
import { startWhatsAppSession } from "./startWhatsAppSession";
import { WhatsAppError } from "./WhatsAppError";

type PublicTypebotToStart = Awaited<
  ReturnType<typeof findPublicTypebotToStart>
>;

const MESSAGE_TOO_OLD_ELAPSED_MS = 3 * 60 * 1000; // 3 minutes
const RESET_EMPTY_SESSION_AFTER_MS = 10 * 60 * 1000; // 10 minutes
const INCOMING_MEDIA_MESSAGE_DEBOUNCE = 3_000;

type Props = {
  receivedMessages: WhatsAppIncomingMessage[];
  sessionId: string;
  credentialsId?: string;
  credentialsData?: WhatsAppCredentials["data"];
  phoneNumberId?: string;
  workspaceId?: string;
  contact?: NonNullable<SessionState["whatsApp"]>["contact"];
  referral?: WhatsAppMessageReferral;
  callFrom?: "webhook";
};

const areMessagesTooOld = (receivedMessages: WhatsAppIncomingMessage[]) => {
  return receivedMessages.every(
    (message) =>
      new Date(Number(message.timestamp) * 1000).getTime() <
      Date.now() - MESSAGE_TOO_OLD_ELAPSED_MS,
  );
};

export const resumeWhatsAppFlow = async ({
  receivedMessages,
  referral,
  sessionId,
  workspaceId,
  credentialsId,
  credentialsData,
  phoneNumberId,
  contact,
  callFrom,
}: Props) => {
  if (receivedMessages.length === 0)
    throw new WhatsAppError("Received messages is empty");
  if (areMessagesTooOld(receivedMessages))
    throw new WhatsAppError("Message is too old", {
      timestamps: receivedMessages.map((message) => message.timestamp),
    });

  const isPreview = workspaceId === undefined || credentialsId === undefined;

  const credentials =
    credentialsData ??
    (await getWhatsAppCredentials({
      credentialsId,
      workspaceId,
      isPreview,
    }));
  if (!credentials) throw new WhatsAppError("Could not find credentials");

  if (
    phoneNumberId &&
    credentials.provider === "meta" &&
    credentials.phoneNumberId !== phoneNumberId
  )
    throw new WhatsAppError("Credentials point to another phone ID", {
      credentialsPhoneNumberId: credentials.phoneNumberId,
      receivedPhoneNumberId: phoneNumberId,
    });

  let session = await getSession(sessionId);

  if (
    session?.state &&
    !isStartedAsWhatsAppSession(session.state, { isPreview })
  ) {
    if (callFrom === "webhook")
      throw new WhatsAppError(
        "Webhook response targets a session not started from WhatsApp",
      );
    session = null;
  }

  if (session && !session.state) {
    if (
      session.updatedAt.getTime() + RESET_EMPTY_SESSION_AFTER_MS <
      Date.now()
    ) {
      console.warn("Old empty session, resetting...");
      session = null;
    } else {
      throw new WhatsAppError(
        "Session is empty. Most likely a new session with initial reply state.",
      );
    }
  }

  const isSessionExpired =
    isDefined(session?.state) &&
    isDefined(session.state.expiryTimeout) &&
    session?.updatedAt.getTime() + session.state.expiryTimeout < Date.now();

  // Throws when no bot would answer, before anything marks the session as
  // replying: a leftover mark would drop the contact's next message. It also
  // keeps the typing indicator below for messages a bot answers, as Meta
  // recommends.
  const publicTypebotToStart =
    isDefined(session?.state) && !isSessionExpired
      ? undefined
      : await findPublicTypebotToStart({
          workspaceId,
          credentialsId,
          incomingMessage: await convertWhatsAppMessageToTypebotMessage({
            messages: receivedMessages,
            workspaceId,
            credentials,
          }),
        });

  const markSessionAsReplying = () =>
    upsertSession(sessionId, {
      isReplying: true,
      // Clears a stored state this conversation does not continue, so that a
      // parallel message finds an empty session.
      state: session?.state ? undefined : null,
    });

  const aggregationResponse =
    await aggregateParallelMediaMessagesIfRedisEnabled({
      receivedMessages,
      sessionId,
      markSessionAsReplying,
    });

  if (aggregationResponse.status === "found newer message")
    throw new WhatsAppError("Found newer message, skipping this one");

  if (!isSessionExpired && session?.isReplying && callFrom !== "webhook")
    throw new WhatsAppError("Is in reply state");
  if (aggregationResponse.status === "treat as unique message")
    await markSessionAsReplying();

  const currentTypebot = session?.state?.typebotsQueue[0].typebot;
  const { block } =
    (!isSessionExpired && currentTypebot && session?.state?.currentBlockId
      ? getBlockById(session.state.currentBlockId, currentTypebot.groups)
      : undefined) ?? {};
  const convertMessages = (typebotId: string | undefined) =>
    convertWhatsAppMessageToTypebotMessage({
      messages: aggregationResponse.incomingMessages,
      workspaceId,
      credentials,
      typebotId,
      resultId: isSessionExpired
        ? undefined
        : session?.state?.typebotsQueue[0].resultId,
      uploadOwnerId: session?.state?.typebotsQueue.findLast(
        (entry) => entry.resultId === session?.state?.typebotsQueue[0].resultId,
      )?.typebot.id,
      block,
    });
  const reply = await convertMessages(currentTypebot?.id);
  // A new session has no typebot yet, so media URLs have to be rebuilt once
  // the typebot to start is known.
  const convertReply =
    !session?.state || isSessionExpired ? convertMessages : undefined;

  // Marking the latest message as read also marks the earlier ones.
  const latestIncomingMessageId = aggregationResponse.incomingMessages.findLast(
    (message) => message.id,
  )?.id;
  const typingIndicatorSending = latestIncomingMessageId
    ? sendWhatsAppTypingIndicator({
        messageId: latestIncomingMessageId,
        credentials,
      })
    : undefined;

  try {
    await withSessionStore(sessionId, async (sessionStore) => {
      const {
        input,
        logs,
        visitedEdges,
        setVariableHistory,
        newSessionState,
        isWaitingForWebhook,
      } = await resumeFlowAndSendWhatsAppMessages({
        sessionId,
        to: receivedMessages[0].from || receivedMessages[0].from_user_id || "",
        typingIndicatorSending,
        credentials,
        isSessionExpired,
        reply,
        convertReply,
        state: session?.state,
        sessionStore,
        contact,
        publicTypebotToStart,
        referral,
      });

      await saveStateToDatabase({
        clientSideActions: [],
        input,
        logs,
        sessionId: {
          type: "existing",
          id: sessionId,
        },
        session: {
          state: {
            ...newSessionState,
            currentBlockId:
              !input && !isWaitingForWebhook
                ? undefined
                : newSessionState.currentBlockId,
          },
        },
        isWaitingForExternalEvent: isWaitingForWebhook,
        visitedEdges,
        setVariableHistory,
      });
    });
  } finally {
    // Keeps the request alive until Meta answered, even when the flow failed.
    await typingIndicatorSending;
  }
};

// `whatsApp` proves nothing here: resuming adds it to any state. These fields
// are only set when the session starts, and a web preview, which also has a
// `previewUserId`, never runs under an ID its caller chose.
const isStartedAsWhatsAppSession = (
  state: SessionState,
  { isPreview }: { isPreview: boolean },
) => isDefined(isPreview ? state.previewUserId : state.expiryTimeout);

const getWhatsAppCredentials = async ({
  credentialsId,
  workspaceId,
  isPreview,
}: {
  credentialsId?: string;
  workspaceId?: string;
  isPreview: boolean;
}): Promise<WhatsAppCredentials["data"] | undefined> => {
  if (isPreview) {
    if (
      !env.META_SYSTEM_USER_TOKEN ||
      !env.WHATSAPP_PREVIEW_FROM_PHONE_NUMBER_ID
    )
      return;
    return {
      provider: "meta",
      systemUserAccessToken: env.META_SYSTEM_USER_TOKEN,
      phoneNumberId: env.WHATSAPP_PREVIEW_FROM_PHONE_NUMBER_ID,
    };
  }

  if (!credentialsId || !workspaceId) return;

  const credentials = await getCredentials(credentialsId, workspaceId);
  if (!credentials) return;
  const data = (await decrypt(
    credentials.data,
    credentials.iv,
  )) as WhatsAppCredentials["data"];
  return data;
};

/**
 * Leverages Redis to aggregate incoming media messages.
 * For now, only used for media messages because they are by default sent as multiple sequential messages by WhatsApp.
 */
const aggregateParallelMediaMessagesIfRedisEnabled = async ({
  receivedMessages,
  sessionId,
  markSessionAsReplying,
}: {
  receivedMessages: WhatsAppIncomingMessage[];
  sessionId: string;
  markSessionAsReplying: () => Promise<unknown>;
}): Promise<
  | {
      status: "treat as unique message";
      incomingMessages: WhatsAppIncomingMessage[];
    }
  | {
      status: "found newer message";
    }
  | {
      status: "ready to reply";
      incomingMessages: WhatsAppIncomingMessage[];
    }
> => {
  if (
    redis &&
    ["document", "video", "image"].includes(receivedMessages[0].type)
  ) {
    const redisKey = `wasession:${sessionId}`;
    try {
      const len = await redis.rpush(
        redisKey,
        JSON.stringify(receivedMessages[0]),
      );

      if (len === 1) await markSessionAsReplying();

      await new Promise((resolve) =>
        setTimeout(resolve, INCOMING_MEDIA_MESSAGE_DEBOUNCE),
      );

      const newMessagesResponse = await redis.lrange(redisKey, 0, -1);

      if (!newMessagesResponse || newMessagesResponse.length > len)
        return { status: "found newer message" };

      redis.del(redisKey).then();

      return {
        status: "ready to reply",
        incomingMessages: newMessagesResponse.map((msgStr) =>
          JSON.parse(msgStr),
        ),
      };
    } catch (error) {
      console.error(
        "Failed to process webhook event:",
        error,
        receivedMessages,
      );
    }
  }

  return {
    status: "treat as unique message",
    incomingMessages: receivedMessages,
  };
};

const resumeFlowAndSendWhatsAppMessages = async (props: {
  sessionId: string;
  to: string;
  typingIndicatorSending: Promise<void> | undefined;
  state: SessionState | null | undefined;
  sessionStore: SessionStore;
  reply: Message | undefined;
  convertReply?: (typebotId: string) => Promise<Message | undefined>;
  contact?: NonNullable<SessionState["whatsApp"]>["contact"];
  referral?: WhatsAppMessageReferral;
  credentials: WhatsAppCredentials["data"];
  isSessionExpired: boolean | null;
  publicTypebotToStart: PublicTypebotToStart | undefined;
}) => {
  const resumeResponse = await resumeFlow(props);

  const {
    input,
    logs,
    messages,
    clientSideActions,
    visitedEdges,
    setVariableHistory,
    newSessionState,
  } = resumeResponse;

  const isFirstChatChunk = (!props.state || props.isSessionExpired) ?? false;
  // A typing indicator reaching Meta after the reply would show "typing..."
  // under the answer.
  await props.typingIndicatorSending;
  const result = await sendChatReplyToWhatsApp({
    to: props.to,
    messages,
    input,
    isFirstChatChunk,
    clientSideActions,
    credentials: props.credentials,
    state: newSessionState,
  });
  if (result?.type === "replyToSend")
    return resumeFlowAndSendWhatsAppMessages({
      ...props,
      state: newSessionState,
      // The first pass already (re)started the session, so the rest continues it.
      isSessionExpired: false,
      reply: result.replyToSend
        ? {
            type: "text",
            text: result.replyToSend,
          }
        : undefined,
    });

  return {
    input,
    logs,
    visitedEdges,
    setVariableHistory,
    newSessionState,
    isWaitingForWebhook: result?.type === "shouldWaitForWebhook",
  };
};

const resumeFlow = ({
  sessionId,
  state,
  isSessionExpired,
  reply,
  convertReply,
  contact,
  referral,
  publicTypebotToStart,
  sessionStore,
}: {
  convertReply?: (typebotId: string) => Promise<Message | undefined>;
  sessionId: string;
  reply: Message | undefined;
  contact?: NonNullable<SessionState["whatsApp"]>["contact"];
  referral?: WhatsAppMessageReferral;
  state: SessionState | null | undefined;
  isSessionExpired: boolean | null;
  publicTypebotToStart: PublicTypebotToStart | undefined;
  sessionStore: SessionStore;
}) => {
  if (state && !isSessionExpired)
    return continueBotFlow(reply, {
      sessionId,
      version: 2,
      sessionStore,
      state: contact
        ? {
            ...state,
            whatsApp: {
              contact,
              referral: referral
                ? {
                    sourceId: referral.source_id,
                    ctwaClickId: referral.ctwa_clid,
                  }
                : undefined,
            },
          }
        : state,
      textBubbleContentFormat: "richText",
    });
  if (!publicTypebotToStart || !contact)
    throw new WhatsAppError(
      "Can't start WhatsApp session without a typebot to start or contact",
    );
  return startWhatsAppSession({
    incomingMessage: reply,
    convertIncomingMessage: convertReply,
    publicTypebot: publicTypebotToStart,
    contact,
    referral,
    sessionStore,
  });
};
