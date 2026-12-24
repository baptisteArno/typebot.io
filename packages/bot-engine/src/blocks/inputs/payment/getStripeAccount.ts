import { TRPCError } from "@trpc/server";
import type { PaymentInputBlock } from "@typebot.io/blocks-inputs/payment/schema";
import type { SessionState } from "@typebot.io/chat-session/schemas";
import { decrypt } from "@typebot.io/credentials/decrypt";
import { getCredentials } from "@typebot.io/credentials/getCredentials";
import type { StripeCredentials } from "@typebot.io/credentials/schemas";
import { isNotDefined } from "@typebot.io/lib/utils";
import Stripe from "stripe";

export const getStripeAccount = async (
  options: PaymentInputBlock["options"],
  state: SessionState,
) => {
  if (!options?.credentialsId)
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: "Missing credentialsId",
    });
  const stripeKeys = await getStripeInfo(
    options.credentialsId,
    state.workspaceId,
  );
  if (!stripeKeys)
    throw new TRPCError({
      code: "NOT_FOUND",
      message: "Credentials not found",
    });
  const isPreview = isNotDefined(state.typebotsQueue[0].resultId);
  return {
    stripe: new Stripe(
      isPreview && stripeKeys.test?.secretKey
        ? stripeKeys.test.secretKey
        : stripeKeys.live.secretKey,
      { apiVersion: "2024-09-30.acacia" },
    ),
    publicKey:
      isPreview && stripeKeys.test?.publicKey
        ? stripeKeys.test.publicKey
        : stripeKeys.live.publicKey,
  };
};

const getStripeInfo = async (
  credentialsId: string,
  workspaceId: string,
): Promise<StripeCredentials["data"] | undefined> => {
  const credentials = await getCredentials(credentialsId, workspaceId);
  if (!credentials) return;
  return (await decrypt(
    credentials.data,
    credentials.iv,
  )) as StripeCredentials["data"];
};
