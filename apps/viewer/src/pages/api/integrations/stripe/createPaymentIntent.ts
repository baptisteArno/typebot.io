import { defaultPaymentInputOptions } from "@typebot.io/blocks-inputs/payment/constants";
import type { PaymentInputBlock } from "@typebot.io/blocks-inputs/payment/schema";
import { decrypt } from "@typebot.io/credentials/decrypt";
import type { StripeCredentials } from "@typebot.io/credentials/schemas";
import {
  badRequest,
  forbidden,
  initMiddleware,
  methodNotAllowed,
} from "@typebot.io/lib/api/utils";
import prisma from "@typebot.io/prisma";
import {
  deleteSessionStore,
  getSessionStore,
} from "@typebot.io/runtime-session-store";
import { parseVariables } from "@typebot.io/variables/parseVariables";
import type { Variable } from "@typebot.io/variables/schemas";
import Cors from "cors";
import type { NextApiRequest, NextApiResponse } from "next";
import Stripe from "stripe";
import { findPublishedPaymentOptions } from "@/features/legacyBotEngine/findPublishedPaymentOptions";

const cors = initMiddleware(Cors());

const currencySymbols: { [key: string]: string } = {
  USD: "$",
  EUR: "€",
  CRC: "₡",
  GBP: "£",
  ILS: "₪",
  INR: "₹",
  JPY: "¥",
  KRW: "₩",
  NGN: "₦",
  PHP: "₱",
  PLN: "zł",
  PYG: "₲",
  THB: "฿",
  UAH: "₴",
  VND: "₫",
};

const handler = async (req: NextApiRequest, res: NextApiResponse) => {
  await cors(req, res);
  if (req.method === "POST") {
    const {
      inputOptions: requestedOptions,
      isPreview,
      variables,
    } = (typeof req.body === "string" ? JSON.parse(req.body) : req.body) as {
      inputOptions: PaymentInputBlock["options"];
      isPreview: boolean;
      variables: Variable[];
    };
    if (!requestedOptions?.credentialsId) return forbidden(res);
    const credentials = await prisma.credentials.findUnique({
      where: { id: requestedOptions.credentialsId },
    });
    if (credentials?.type !== "stripe") return forbidden(res);
    const inputOptions = await findPublishedPaymentOptions(
      requestedOptions,
      credentials.workspaceId,
    );
    if (!inputOptions)
      return forbidden(
        res,
        "This payment is not one a published bot asks for. Refresh the page to start again.",
      );
    const stripeKeys = (await decrypt(
      credentials.data,
      credentials.iv,
    )) as StripeCredentials["data"];
    const stripe = new Stripe(
      isPreview && stripeKeys?.test?.secretKey
        ? stripeKeys.test.secretKey
        : stripeKeys.live.secretKey,
      { apiVersion: "2024-09-30.acacia" },
    );

    const currency =
      inputOptions.currency ?? defaultPaymentInputOptions.currency;

    const mockedSessionId = "legacy-stripe";
    const sessionStore = getSessionStore(mockedSessionId);
    const amount = Math.round(
      Number(
        parseVariables(inputOptions.amount, {
          variables,
          sessionStore,
        }),
      ) * (isZeroDecimalCurrency(currency) ? 1 : 100),
    );
    if (isNaN(amount)) return badRequest(res);
    // Create a PaymentIntent with the order amount and currency
    const receiptEmail = parseVariables(
      inputOptions.additionalInformation?.email,
      {
        variables,
        sessionStore,
      },
    );
    deleteSessionStore(mockedSessionId);
    try {
      const paymentIntent = await stripe.paymentIntents.create({
        amount,
        currency,
        receipt_email: receiptEmail === "" ? undefined : receiptEmail,
        automatic_payment_methods: {
          enabled: true,
        },
      });

      return res.send({
        clientSecret: paymentIntent.client_secret,
        publicKey:
          isPreview && stripeKeys.test?.publicKey
            ? stripeKeys.test.publicKey
            : stripeKeys.live.publicKey,
        amountLabel: `${amount / (isZeroDecimalCurrency(currency) ? 1 : 100)}${
          currencySymbols[currency] ?? ` ${currency}`
        }`,
      });
    } catch (err) {
      if (typeof err === "object" && err && "raw" in err) {
        const error = (err as { raw: Stripe.StripeRawError }).raw;
        return res.status(error.statusCode ?? 500).send({
          error: {
            name: `${error.type} ${error.param}`,
            message: error.message,
          },
        });
      } else {
        return res.status(500).send({
          err,
        });
      }
    }
  }
  return methodNotAllowed(res);
};

// https://stripe.com/docs/currencies#zero-decimal
const isZeroDecimalCurrency = (currency: string) =>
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

export default handler;
