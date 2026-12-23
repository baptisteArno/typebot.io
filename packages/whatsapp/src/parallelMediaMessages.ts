import redis from "@typebot.io/lib/redis";
import type { WhatsAppIncomingMessage } from "./schemas";

const DEBOUNCE_MS = 3_000;
const POLLING_INTERVAL_MS = 500;
const QUEUE_EXPIRY_SECONDS = 60;

/** The session as a message read it before trying to claim the turn. */
type ReadSession = {
  sessionId: string;
  createdAt: Date | undefined;
  isReplying: boolean;
};

export const isMediaMessage = ({ type }: WhatsAppIncomingMessage) =>
  ["document", "video", "image"].includes(type);

/**
 * WhatsApp sends each media of a selection as its own message. The ones that
 * did not claim the turn leave their media to the one that did.
 */
export const queueMediaMessages = async (
  messages: WhatsAppIncomingMessage[],
  readSession: ReadSession,
) => {
  if (!redis) return;
  const queueKey = getQueueKey(readSession);
  try {
    await redis.rpush(
      queueKey,
      ...messages.map((message) => JSON.stringify(message)),
    );
    await redis.expire(queueKey, QUEUE_EXPIRY_SECONDS);
  } catch (error) {
    console.error("Failed to queue WhatsApp media messages:", error);
  }
};

/** Waits until no other media message has joined the claimed turn for a while. */
export const collectQueuedMediaMessages = async ({
  sessionId,
  readCreatedAt,
  claimedCreatedAt,
}: {
  sessionId: string;
  readCreatedAt: Date | undefined;
  claimedCreatedAt: Date;
}): Promise<WhatsAppIncomingMessage[]> => {
  if (!redis) return [];
  // Media sent at the same time read the session either before or after the
  // claim. No other turn reads these two queues.
  const queueKeys = [
    getQueueKey({ sessionId, createdAt: readCreatedAt, isReplying: false }),
    getQueueKey({ sessionId, createdAt: claimedCreatedAt, isReplying: true }),
  ];
  let queuedMessages: string[] = [];
  try {
    let lastArrivalTime = Date.now();
    while (Date.now() - lastArrivalTime < DEBOUNCE_MS) {
      await new Promise((resolve) => setTimeout(resolve, POLLING_INTERVAL_MS));
      const messages: string[] = [];
      for (const queueKey of queueKeys)
        messages.push(...(await redis.lrange(queueKey, 0, -1)));
      if (messages.length > queuedMessages.length) {
        queuedMessages = messages;
        lastArrivalTime = Date.now();
      }
    }
    await redis.del(...queueKeys);
  } catch (error) {
    console.error("Failed to collect WhatsApp media messages:", error);
  }
  return queuedMessages.map((message) => JSON.parse(message));
};

const getQueueKey = ({ sessionId, createdAt, isReplying }: ReadSession) =>
  `wasession:${sessionId}:${createdAt?.getTime() ?? "new"}:${isReplying ? "replying" : "idle"}`;
