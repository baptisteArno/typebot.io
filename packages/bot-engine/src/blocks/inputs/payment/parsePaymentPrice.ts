import { TRPCError } from "@trpc/server";
import { defaultPaymentInputOptions } from "@typebot.io/blocks-inputs/payment/constants";
import type { PaymentInputBlock } from "@typebot.io/blocks-inputs/payment/schema";
import type { SessionStore } from "@typebot.io/runtime-session-store";
import { parseVariables } from "@typebot.io/variables/parseVariables";
import type { Variable } from "@typebot.io/variables/schemas";

export const parsePaymentPrice = (
  options: PaymentInputBlock["options"],
  {
    sessionStore,
    variables,
  }: { sessionStore: SessionStore; variables: Variable[] },
) => {
  const currency = options?.currency || defaultPaymentInputOptions.currency;
  const amount = Math.round(
    Number(parseVariables(options?.amount, { variables, sessionStore })) *
      (isZeroDecimalCurrency(currency) ? 1 : 100),
  );
  if (Number.isNaN(amount))
    throw new TRPCError({
      code: "BAD_REQUEST",
      message:
        "Could not parse amount, make sure your block is configured correctly",
    });
  return { amount, currency };
};

// https://stripe.com/docs/currencies#zero-decimal
export const isZeroDecimalCurrency = (currency: string) =>
  [
    "BIF",
    "CLP",
    "DJF",
    "GNF",
    "JPY",
    "KMF",
    "KRW",
    "MGA",
    "PYG",
    "RWF",
    "UGX",
    "VND",
    "VUV",
    "XAF",
    "XOF",
    "XPF",
  ].includes(currency);
