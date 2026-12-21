import { env } from "@typebot.io/env";
import prisma from "@typebot.io/prisma";
import Stripe from "stripe";

export const cancelDeletedWorkspaceSubscriptions = async (stripeId: string) => {
  if (!env.STRIPE_SECRET_KEY) throw new Error("Missing STRIPE_SECRET_KEY");

  const owner = await prisma.workspace.findUnique({
    where: { stripeId },
    select: { id: true },
  });
  if (owner)
    throw new Error("Stripe customer belongs to an existing workspace");

  const stripe = new Stripe(env.STRIPE_SECRET_KEY, {
    apiVersion: "2024-09-30.acacia",
  });
  const errors: unknown[] = [];
  for await (const subscription of stripe.subscriptions.list({
    customer: stripeId,
    limit: 100,
  })) {
    try {
      await stripe.subscriptions.cancel(subscription.id);
    } catch (error) {
      errors.push(error);
    }
  }
  if (errors.length)
    throw new AggregateError(
      errors,
      "Failed to cancel workspace subscriptions",
    );
};
