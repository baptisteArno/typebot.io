import { expect, it, mock } from "bun:test";

mock.module("@typebot.io/env", () => ({
  env: { STRIPE_SECRET_KEY: "sk_test" },
}));
mock.module("@typebot.io/prisma", () => ({
  default: {
    workspace: {
      findFirst: async () => ({
        stripeId: "cus_1",
        members: [{ userId: "user-1", role: "ADMIN" }],
      }),
    },
  },
}));
mock.module("stripe", () => ({
  default: class {
    subscriptions = {
      list: async () => ({
        data: [
          {
            status: "active",
            currency: "eur",
            created: 1,
            cancel_at: null,
            current_period_start: Date.UTC(2026, 11, 1) / 1000,
            current_period_end: Date.UTC(2027, 0, 1) / 1000,
          },
        ],
      }),
    };
  },
}));

const { handleGetSubscription } = await import("./handleGetSubscription");

it("returns the dates of the current billing period", async () => {
  const { subscription } = await handleGetSubscription({
    input: { workspaceId: "workspace-1" },
    context: { user: { id: "user-1", email: "admin@example.com" } },
  });

  expect(subscription?.currentBillingPeriod).toEqual({
    start: new Date("2026-12-01T00:00:00.000Z"),
    end: new Date("2027-01-01T00:00:00.000Z"),
  });
});
