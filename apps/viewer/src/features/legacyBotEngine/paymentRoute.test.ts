import { beforeEach, expect, it, mock } from "bun:test";
import type { NextApiRequest, NextApiResponse } from "next";

const options = {
  credentialsId: "stripe",
  amount: "{{Price}}",
  currency: "EUR",
  additionalInformation: { email: "{{Email}}" },
};
const variables = [
  { id: "price", name: "Price", value: "12.5" },
  { id: "email", name: "Email", value: "john@example.org" },
];

let publishedBot: {
  version: string | null;
  workspaceId: string;
  isArchived: boolean;
  isClosed: boolean;
  isSuspended: boolean;
};
let credentialsType: string;
let stripeError: object | undefined;
let paymentIntents: { key: string; params: object }[] = [];

mock.module("isolated-vm", () => ({ default: {}, Isolate: class {} }));
mock.module("@typebot.io/env", () => ({ env: {} }));
mock.module("stripe", () => ({
  default: class {
    constructor(private key: string) {}
    paymentIntents = {
      create: async (params: object) => {
        if (stripeError) throw stripeError;
        paymentIntents.push({ key: this.key, params });
        return { client_secret: "client-secret" };
      },
    };
  },
}));
mock.module("@typebot.io/credentials/decrypt", () => ({
  decrypt: async () => ({
    live: { secretKey: "live-key", publicKey: "live-public-key" },
    test: { secretKey: "test-key", publicKey: "test-public-key" },
  }),
}));
mock.module("@typebot.io/prisma", () => ({
  default: {
    credentials: {
      findUnique: async ({ where }: { where: { id: string } }) =>
        ["stripe", "unused-stripe"].includes(where.id)
          ? {
              type: credentialsType,
              workspaceId: "workspace",
              data: "encrypted",
              iv: "iv",
            }
          : null,
    },
    publicTypebot: {
      findMany: async ({
        where,
      }: {
        where: {
          version: null;
          typebot: {
            workspaceId: string;
            isArchived: boolean;
            isClosed: boolean;
            workspace: { isSuspended: boolean };
          };
        };
      }) =>
        publishedBot.version === where.version &&
        publishedBot.workspaceId === where.typebot.workspaceId &&
        publishedBot.isArchived === where.typebot.isArchived &&
        publishedBot.isClosed === where.typebot.isClosed &&
        publishedBot.isSuspended === where.typebot.workspace.isSuspended
          ? [
              {
                groups: [
                  { blocks: [{ type: "text" }] },
                  {
                    blocks: [
                      {
                        type: "payment input",
                        options: { ...options, amount: "5" },
                      },
                      { type: "payment input", options },
                    ],
                  },
                ],
              },
            ]
          : [],
    },
  },
}));

const { default: handler } = await import(
  "@/pages/api/integrations/stripe/createPaymentIntent"
);

const createPayment = async (inputOptions: object) => {
  const response: { status: number; body?: object } = { status: 200 };
  const res = {
    getHeader: () => undefined,
    setHeader: () => {},
    status: (status: number) => {
      response.status = status;
      return res;
    },
    send: (body: object) => {
      response.body = body;
    },
    json: (body: object) => {
      response.body = body;
    },
  };
  await handler(
    {
      method: "POST",
      headers: {},
      body: JSON.stringify({ inputOptions, isPreview: false, variables }),
    } as unknown as NextApiRequest,
    res as unknown as NextApiResponse,
  );
  return response;
};

beforeEach(() => {
  paymentIntents = [];
  credentialsType = "stripe";
  stripeError = undefined;
  publishedBot = {
    version: null,
    workspaceId: "workspace",
    isArchived: false,
    isClosed: false,
    isSuspended: false,
  };
});

it("creates the payment of a published bot without a version", async () => {
  expect(await createPayment(options)).toEqual({
    status: 200,
    body: {
      clientSecret: "client-secret",
      publicKey: "live-public-key",
      amountLabel: "12.5€",
    },
  });
  expect(paymentIntents).toEqual([
    {
      key: "live-key",
      params: {
        amount: 1250,
        currency: "EUR",
        receipt_email: "john@example.org",
        automatic_payment_methods: { enabled: true },
      },
    },
  ]);
});

it.each([
  ["another amount", { amount: "1" }],
  ["another currency", { currency: "USD" }],
  ["another receipt email", { additionalInformation: { email: "a@b.c" } }],
  ["no amount", { amount: undefined }],
  ["an unknown account", { credentialsId: "unknown" }],
  ["an account the bot doesn't use", { credentialsId: "unused-stripe" }],
])("refuses a payment with %s", async (_, change) => {
  expect((await createPayment({ ...options, ...change })).status).toBe(403);
  expect(paymentIntents).toEqual([]);
});

it.each([
  ["has a version", { version: "6.1" }],
  ["is in another workspace", { workspaceId: "other" }],
  ["is archived", { isArchived: true }],
  ["is closed", { isClosed: true }],
  ["belongs to a suspended workspace", { isSuspended: true }],
])("refuses the payment when the bot %s", async (_, change) => {
  publishedBot = { ...publishedBot, ...change };
  expect((await createPayment(options)).status).toBe(403);
  expect(paymentIntents).toEqual([]);
});

it("refuses credentials that aren't for Stripe", async () => {
  credentialsType = "smtp";
  expect((await createPayment(options)).status).toBe(403);
  expect(paymentIntents).toEqual([]);
});

it("answers with the error of Stripe", async () => {
  stripeError = {
    raw: {
      statusCode: 400,
      type: "invalid_request_error",
      param: "amount",
      message: "Amount too small",
    },
  };
  expect(await createPayment(options)).toEqual({
    status: 400,
    body: {
      error: {
        name: "invalid_request_error amount",
        message: "Amount too small",
      },
    },
  });
});
