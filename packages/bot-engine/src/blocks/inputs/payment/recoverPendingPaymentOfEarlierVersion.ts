import type { PaymentInputBlock } from "@typebot.io/blocks-inputs/payment/schema";
import type { SessionState } from "@typebot.io/chat-session/schemas";
import prisma from "@typebot.io/prisma";
import type { SessionStore } from "@typebot.io/runtime-session-store";
import { getStripeAccount } from "./getStripeAccount";
import { parsePaymentPrice } from "./parsePaymentPrice";

const maxSecondsBetweenCreationAndSave = 10;
const maxClockDriftInSeconds = 2;

/**
 * Sessions saved before `pendingPayment` existed do not store their
 * PaymentIntent. It was created in the request that last saved the session.
 */
export const recoverPendingPaymentOfEarlierVersion = async (
  block: PaymentInputBlock,
  {
    sessionId,
    state,
    sessionStore,
  }: {
    sessionId: string | undefined;
    state: SessionState;
    sessionStore: SessionStore;
  },
): Promise<NonNullable<SessionState["pendingPayment"]>> => {
  const price = parsePaymentPrice(block.options, {
    variables: state.typebotsQueue[0].typebot.variables,
    sessionStore,
  });
  // WhatsApp cannot display the form, and saves the session before each reply.
  const session =
    sessionId && !state.whatsApp
      ? await prisma.chatSession.findUnique({
          where: { id: sessionId },
          select: { updatedAt: true },
        })
      : null;
  const pendingPayment = {
    blockId: block.id,
    ...price,
    typebotsQueueLength: state.typebotsQueue.length,
  };
  if (!session) return { ...pendingPayment, possiblePaymentIntentIds: [] };
  const savedAt = Math.floor(session.updatedAt.getTime() / 1000);
  const { stripe } = await getStripeAccount(block.options, state);
  const paymentIntents = await stripe.paymentIntents
    .list({
      created: {
        gte: savedAt - maxSecondsBetweenCreationAndSave,
        lte: savedAt + maxClockDriftInSeconds,
      },
      limit: 100,
    })
    .autoPagingToArray({ limit: 10_000 });
  return {
    ...pendingPayment,
    possiblePaymentIntentIds: paymentIntents
      .filter(
        ({ amount, currency }) =>
          amount === price.amount && currency === price.currency.toLowerCase(),
      )
      .map(({ id }) => id),
  };
};
