import { ORPCError } from "@orpc/server";
import { env } from "@typebot.io/env";
import prisma from "@typebot.io/prisma";
import { Plan } from "@typebot.io/prisma/enum";
import { trackEvents } from "@typebot.io/telemetry/trackEvents";
import type { User } from "@typebot.io/user/schemas";
import { isAdminWriteWorkspaceForbidden } from "@typebot.io/workspaces/isAdminWriteWorkspaceForbidden";
import { workspaceSchema } from "@typebot.io/workspaces/schemas";
import Stripe from "stripe";
import { z } from "zod";
import { applyWorkspaceSubscription } from "../helpers/applyWorkspaceSubscription";

export const updateSubscriptionInputSchema = z.object({
  workspaceId: z.string(),
  plan: z.enum([Plan.STARTER, Plan.PRO]),
  returnUrl: z.string(),
});

export const handleUpdateSubscription = async ({
  input,
  context: { user },
}: {
  input: z.infer<typeof updateSubscriptionInputSchema>;
  context: { user: Pick<User, "email" | "id"> };
}) => {
  const { workspaceId, plan } = input;

  if (!env.STRIPE_SECRET_KEY)
    throw new ORPCError("INTERNAL_SERVER_ERROR", {
      message: "Stripe environment variables are missing",
    });
  const workspace = await prisma.workspace.findFirst({
    where: {
      id: workspaceId,
    },
    select: {
      isPastDue: true,
      stripeId: true,
      plan: true,
      members: {
        select: {
          userId: true,
          role: true,
        },
      },
    },
  });
  if (workspace?.isPastDue)
    throw new ORPCError("BAD_REQUEST", {
      message:
        "You have unpaid invoices. Please head over your billing portal to pay it.",
    });
  if (!workspace?.stripeId || isAdminWriteWorkspaceForbidden(workspace, user))
    throw new ORPCError("NOT_FOUND", {
      message: "Workspace not found",
    });
  if (workspace.plan === Plan.ENTERPRISE)
    throw new ORPCError("BAD_REQUEST", {
      message:
        "Enterprise subscriptions are managed by the Typebot team. Contact us to change your plan.",
    });

  const stripe = new Stripe(env.STRIPE_SECRET_KEY, {
    apiVersion: "2024-09-30.acacia",
  });
  const { data } = await stripe.subscriptions.list({
    customer: workspace.stripeId,
    limit: 1,
    status: "active",
  });
  const subscription = data[0] as Stripe.Subscription | undefined;
  const currentPlanItemId = subscription?.items.data.find((item) =>
    [env.STRIPE_STARTER_PRICE_ID, env.STRIPE_PRO_PRICE_ID].includes(
      item.price.id,
    ),
  )?.id;
  const currentUsageItemId = subscription?.items.data.find(
    (item) =>
      item.price.id === env.STRIPE_STARTER_CHATS_PRICE_ID ||
      item.price.id === env.STRIPE_PRO_CHATS_PRICE_ID,
  )?.id;
  if (subscription && (!currentPlanItemId || !currentUsageItemId))
    throw new ORPCError("BAD_REQUEST", {
      message:
        "Your subscription is not a standard plan. Contact us to change your plan.",
    });

  const items = [
    {
      id: currentPlanItemId,
      price:
        plan === Plan.STARTER
          ? env.STRIPE_STARTER_PRICE_ID
          : env.STRIPE_PRO_PRICE_ID,
      quantity: 1,
    },
    {
      id: currentUsageItemId,
      price:
        plan === Plan.STARTER
          ? env.STRIPE_STARTER_CHATS_PRICE_ID
          : env.STRIPE_PRO_CHATS_PRICE_ID,
    },
  ];

  if (subscription && plan === "STARTER") {
    const totalChatsUsed = await prisma.result.count({
      where: {
        typebot: { workspaceId },
        hasStarted: true,
        createdAt: {
          gte: new Date(subscription.current_period_start * 1000),
        },
      },
    });
    if (totalChatsUsed >= 4000) {
      throw new ORPCError("BAD_REQUEST", {
        message:
          "You have collected more than 4000 chats during this billing cycle. You can't downgrade to the Starter.",
      });
    }
  }

  try {
    if (subscription)
      await stripe.subscriptions.update(subscription.id, {
        items,
        proration_behavior: "always_invoice",
        payment_behavior: "error_if_incomplete",
        metadata: {
          reason: "explicit update",
        },
      });
    else {
      const customer = await stripe.customers.retrieve(workspace.stripeId);
      if (customer.deleted)
        throw new ORPCError("INTERNAL_SERVER_ERROR", {
          message: "Customer deleted",
        });
      if (!customer.invoice_settings.default_payment_method) {
        const lastPaymentMethod = await stripe.paymentMethods.list({
          customer: workspace.stripeId,
          limit: 1,
        });
        const lastPaymentMethodId = lastPaymentMethod.data[0]?.id;
        if (!lastPaymentMethodId)
          throw new ORPCError("INTERNAL_SERVER_ERROR", {
            message: "Last payment method not found",
          });
        await stripe.customers.update(workspace.stripeId, {
          invoice_settings: {
            default_payment_method: lastPaymentMethodId,
          },
        });
      }
      // Looking up the payment method can take longer than the deletion
      // reconciliation window. Recheck access just before creating a charge.
      const canReactivate = await prisma.workspace.findFirst({
        where: {
          id: workspaceId,
          stripeId: workspace.stripeId,
          isSuspended: false,
          members: { some: { userId: user.id, role: "ADMIN" } },
        },
        select: { id: true },
      });
      if (!canReactivate)
        throw new ORPCError("NOT_FOUND", { message: "Workspace not found" });

      await stripe.subscriptions.create(
        {
          customer: workspace.stripeId,
          metadata: { reactivatedWorkspaceId: workspaceId },
          items,
          proration_behavior: "always_invoice",
          payment_behavior: "error_if_incomplete",
        },
        { timeout: 60_000, maxNetworkRetries: 1 },
      );
    }
  } catch (error) {
    if (error instanceof ORPCError && error.code === "NOT_FOUND") throw error;
    console.error(error);
    return {
      type: "error" as const,
      title: "Payment required",
      description: "Check your payment method and try again.",
    };
  }

  const updatedWorkspace = await applyWorkspaceSubscription(
    workspaceId,
    workspace.stripeId,
    async () => ({
      plan,
      isQuarantined: false,
    }),
  );
  if (!updatedWorkspace)
    throw new ORPCError("NOT_FOUND", { message: "Workspace not found" });

  await trackEvents([
    {
      name: "Subscription updated",
      workspaceId,
      userId: user.id,
      data: {
        prevPlan: workspace.plan,
        plan,
      },
    },
  ]);

  return {
    type: "success" as const,
    workspace: workspaceSchema.parse(updatedWorkspace),
  };
};
