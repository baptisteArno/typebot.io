import type { PaymentInputBlock } from "@typebot.io/blocks-inputs/payment/schema";
import type { SessionState } from "@typebot.io/chat-session/schemas";
import { parseUnknownError } from "@typebot.io/lib/parseUnknownError";
import type { ParsedReply, SuccessReply } from "../../../types";
import { getPendingPaymentStatus } from "./getPendingPaymentStatus";
import { getStripeAccount } from "./getStripeAccount";

const unidentifiedPaymentDescription =
  "Could not tell which Stripe payment belongs to this user. Check in Stripe whether they paid.";

export const paymentCheckErrorDescription =
  "Could not check the payment with Stripe. Make sure the Stripe account of the Payment block still exists and has valid keys.";

const unconfirmedPaymentMessage =
  "Your payment is not confirmed yet. Please check again in a moment.";

export const verifyPaymentReply = async (
  parsedReply: SuccessReply,
  { block, state }: { block: PaymentInputBlock; state: SessionState },
): Promise<{ parsedReply: ParsedReply; newSessionState: SessionState }> => {
  const { pendingPayment } = state;
  if (!pendingPayment)
    return { parsedReply: { status: "fail" }, newSessionState: state };
  if (pendingPayment.isConfirmed)
    return { parsedReply, newSessionState: state };
  try {
    const { stripe } = await getStripeAccount(block.options, state);
    const status = await getPendingPaymentStatus(pendingPayment, stripe);
    if (status.type === "succeeded")
      return {
        parsedReply,
        newSessionState: {
          ...state,
          pendingPayment: { ...pendingPayment, isConfirmed: true },
        },
      };
    if (status.type === "unpaid")
      return { parsedReply: { status: "fail" }, newSessionState: state };
    return {
      parsedReply: {
        status: "fail",
        retryMessage: unconfirmedPaymentMessage,
        logs:
          pendingPayment.possiblePaymentIntentIds.length === 1
            ? undefined
            : [
                {
                  status: "error",
                  description: unidentifiedPaymentDescription,
                },
              ],
      },
      newSessionState: state,
    };
  } catch (err) {
    return {
      parsedReply: {
        status: "fail",
        retryMessage: unconfirmedPaymentMessage,
        logs: [
          {
            status: "error",
            description: paymentCheckErrorDescription,
            details: (await parseUnknownError({ err })).description,
          },
        ],
      },
      newSessionState: state,
    };
  }
};
