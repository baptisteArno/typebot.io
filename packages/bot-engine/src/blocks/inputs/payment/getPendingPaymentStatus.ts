import type { SessionState } from "@typebot.io/chat-session/schemas";
import type Stripe from "stripe";

export const getPendingPaymentStatus = async (
  { possiblePaymentIntentIds }: NonNullable<SessionState["pendingPayment"]>,
  stripe: Stripe,
): Promise<
  | { type: "succeeded" | "unconfirmed" }
  | { type: "unpaid"; payableIntent?: Stripe.PaymentIntent }
> => {
  if (possiblePaymentIntentIds.length === 0) return { type: "unconfirmed" };
  const paymentIntents = await Promise.all(
    possiblePaymentIntentIds.map((id) => stripe.paymentIntents.retrieve(id)),
  );
  if (paymentIntents.every(({ status }) => status === "succeeded"))
    return { type: "succeeded" };
  if (!paymentIntents.every(isUnpaid)) return { type: "unconfirmed" };
  return {
    type: "unpaid",
    payableIntent:
      paymentIntents.length === 1 && paymentIntents[0].status !== "canceled"
        ? paymentIntents[0]
        : undefined,
  };
};

const isUnpaid = ({ status }: Stripe.PaymentIntent) =>
  status === "requires_payment_method" ||
  status === "requires_confirmation" ||
  status === "requires_action" ||
  status === "canceled";
