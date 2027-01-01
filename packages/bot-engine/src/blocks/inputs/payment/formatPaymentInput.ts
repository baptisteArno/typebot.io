import { TRPCError } from "@trpc/server";
import { InputBlockType } from "@typebot.io/blocks-inputs/constants";
import { defaultPaymentInputOptions } from "@typebot.io/blocks-inputs/payment/constants";
import type { PaymentInputBlock } from "@typebot.io/blocks-inputs/payment/schema";
import type { ContinueChatResponse } from "@typebot.io/chat-api/schemas";
import type { SessionState } from "@typebot.io/chat-session/schemas";
import type { SessionStore } from "@typebot.io/runtime-session-store";
import { deepParseVariables } from "@typebot.io/variables/deepParseVariables";
import { parseVariables } from "@typebot.io/variables/parseVariables";
import type Stripe from "stripe";
import { getPrefilledInputValue } from "../../../getPrefilledValue";
import { isPreviewedWithoutEditAccess } from "../../../helpers/isPreviewedWithoutEditAccess";
import { getPendingPaymentStatus } from "./getPendingPaymentStatus";
import { getStripeAccount } from "./getStripeAccount";
import { isZeroDecimalCurrency, parsePaymentPrice } from "./parsePaymentPrice";

export const formatPaymentInput = async (
  block: PaymentInputBlock,
  { state, sessionStore }: { state: SessionState; sessionStore: SessionStore },
): Promise<{
  input: ContinueChatResponse["input"];
  newSessionState: SessionState;
}> => {
  const { variables } = state.typebotsQueue[0].typebot;
  if (await isPreviewedWithoutEditAccess(state))
    return {
      input: deepParseVariables(
        createPaymentButton(block, "Continue without paying"),
        { variables, sessionStore },
      ),
      newSessionState: { ...state, pendingPayment: undefined },
    };

  const price = parsePaymentPrice(block.options, { variables, sessionStore });
  const isResumingPaidReply =
    state.returnMark?.status === "called" &&
    state.returnMark.blockId === block.id;
  const pendingPayment =
    isPaymentForBlockAndPrice(state.pendingPayment, {
      blockId: block.id,
      ...price,
    }) &&
    (!state.pendingPayment?.isConfirmed || isResumingPaidReply)
      ? state.pendingPayment
      : undefined;

  const pendingPaymentStatus = pendingPayment
    ? await getStripeAccount(block.options, state)
        .then(({ stripe }) => getPendingPaymentStatus(pendingPayment, stripe))
        .catch(() => ({ type: "unconfirmed" as const }))
    : undefined;
  // Another form could charge a visitor who already paid.
  if (pendingPaymentStatus && pendingPaymentStatus.type !== "unpaid")
    return {
      input: deepParseVariables(
        createPaymentButton(block, "Check my payment"),
        {
          variables,
          sessionStore,
        },
      ),
      newSessionState: state,
    };

  const { stripe, publicKey } = await getStripeAccount(block.options, state);
  const paymentIntent =
    pendingPaymentStatus?.payableIntent ??
    (await createPaymentIntent(block.options, {
      price,
      state,
      sessionStore,
      stripe,
    }));

  if (!paymentIntent.client_secret)
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: "Could not create payment intent",
    });

  return {
    input: {
      ...deepParseVariables(block, { variables, sessionStore }),
      runtimeOptions: {
        paymentIntentSecret: paymentIntent.client_secret,
        publicKey,
        amountLabel: formatAmountLabel(price),
      },
      prefilledValue: getPrefilledInputValue(variables)(block),
    },
    newSessionState: {
      ...state,
      pendingPayment: {
        blockId: block.id,
        ...price,
        possiblePaymentIntentIds: [paymentIntent.id],
        typebotsQueueLength: state.typebotsQueue.length,
      },
    },
  };
};

const isPaymentForBlockAndPrice = (
  pendingPayment: SessionState["pendingPayment"],
  expected: { blockId: string; amount: number; currency: string },
) =>
  pendingPayment?.blockId === expected.blockId &&
  pendingPayment.amount === expected.amount &&
  pendingPayment.currency === expected.currency;

const createPaymentButton = (block: PaymentInputBlock, content: string) => ({
  id: block.id,
  type: InputBlockType.CHOICE as const,
  // Embeds up to @typebot.io/js 0.2.14 read `options.isMultipleChoice` without
  // checking that `options` exists.
  options: { isMultipleChoice: false },
  items: [
    {
      id: `${block.id}-check-payment`,
      content,
      value:
        block.options?.labels?.success ??
        defaultPaymentInputOptions.labels.success,
    },
  ],
});

const createPaymentIntent = (
  options: PaymentInputBlock["options"],
  {
    price,
    state,
    sessionStore,
    stripe,
  }: {
    price: { amount: number; currency: string };
    state: SessionState;
    sessionStore: SessionStore;
    stripe: Stripe;
  },
) => {
  const { variables } = state.typebotsQueue[0].typebot;
  const receiptEmail = parseVariables(options?.additionalInformation?.email, {
    variables,
    sessionStore,
  });
  return stripe.paymentIntents.create({
    ...price,
    receipt_email: receiptEmail === "" ? undefined : receiptEmail,
    description: parseVariables(options?.additionalInformation?.description, {
      variables,
      sessionStore,
    }),
    automatic_payment_methods: {
      enabled: true,
    },
  });
};

const formatAmountLabel = ({
  amount,
  currency,
}: {
  amount: number;
  currency: string;
}) =>
  new Intl.NumberFormat(currency === "EUR" ? "fr-FR" : undefined, {
    style: "currency",
    currency,
  }).format(amount / (isZeroDecimalCurrency(currency) ? 1 : 100));
