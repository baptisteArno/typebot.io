import { beforeEach, expect, it, mock } from "bun:test";
import type { NextApiRequest, NextApiResponse } from "next";

const savedOptions = {
  provider: "Stripe",
  credentialsId: "stripe",
  amount: "{{Total}}",
  currency: "EUR",
  additionalInformation: { email: "{{Email}}" },
};

let publishedBots: {
  workspaceId: string;
  version: string | null;
  options: object;
}[];
let payments: object[];
let stripeError: object | undefined;

mock.module("isolated-vm", () => ({
  default: {},
  Isolate: class {},
  Reference: class {},
}));
mock.module("@typebot.io/env", () => ({ env: {} }));
mock.module("@typebot.io/prisma", () => ({
  default: {
    credentials: {
      findUnique: async ({ where }: { where: { id: string } }) =>
        ({
          stripe: { type: "stripe", workspaceId: "workspace" },
          smtp: { type: "smtp", workspaceId: "workspace" },
        })[where.id] ?? null,
    },
    publicTypebot: {
      findMany: async ({
        where,
      }: {
        where: { version: null; typebot: { workspaceId: string } };
      }) =>
        publishedBots
          .filter(
            ({ workspaceId, version }) =>
              workspaceId === where.typebot.workspaceId &&
              version === where.version,
          )
          .map(({ options }) => ({
            groups: [{ blocks: [{ type: "payment input", options }] }],
          })),
    },
  },
}));
mock.module("@typebot.io/credentials/decrypt", () => ({
  decrypt: async () => ({
    live: { secretKey: "secret", publicKey: "public" },
  }),
}));
mock.module("stripe", () => ({
  default: class {
    paymentIntents = {
      create: async (payment: object) => {
        if (stripeError) throw stripeError;
        payments.push(payment);
        return { client_secret: "client-secret" };
      },
    };
  },
}));

const { default: handler } = await import(
  "@/pages/api/integrations/stripe/createPaymentIntent"
);

const pay = async (inputOptions: object) => {
  const response: { status: number; body?: any } = { status: 200 };
  const send = (body: unknown) => {
    response.body = body;
  };
  const res = {
    getHeader: () => undefined,
    setHeader: () => {},
    status: (status: number) => {
      response.status = status;
      return res;
    },
    send,
    json: send,
  };
  await handler(
    {
      method: "POST",
      headers: {},
      body: {
        inputOptions,
        variables: [
          { id: "total", name: "Total", value: "12.5" },
          { id: "email", name: "Email", value: "jane@example.org" },
        ],
      },
    } as unknown as NextApiRequest,
    res as unknown as NextApiResponse,
  );
  return response;
};

beforeEach(() => {
  payments = [];
  stripeError = undefined;
  publishedBots = [
    { workspaceId: "workspace", version: null, options: savedOptions },
  ];
});

it("creates the payment of a published block for a visitor", async () => {
  expect(await pay(savedOptions)).toEqual({
    status: 200,
    body: {
      clientSecret: "client-secret",
      publicKey: "public",
      amountLabel: "12.5€",
    },
  });
  expect(payments).toMatchObject([
    { amount: 1250, currency: "EUR", receipt_email: "jane@example.org" },
  ]);
});

it.each([
  ["another amount", { ...savedOptions, amount: "1" }],
  ["another currency", { ...savedOptions, currency: "JPY" }],
  ["unknown credentials", { ...savedOptions, credentialsId: "unknown" }],
  ["no credentials", { ...savedOptions, credentialsId: undefined }],
])("refuses a payment with %s", async (_name, options) => {
  expect((await pay(options)).status).toBe(403);
  expect(payments).toEqual([]);
});

it.each([
  ["another workspace", { workspaceId: "other" }],
  ["the current engine", { version: "6.1" }],
])("refuses credentials only used by a bot of %s", async (_name, change) => {
  publishedBots = [{ ...publishedBots[0]!, ...change }];
  expect((await pay(savedOptions)).status).toBe(403);
  expect(payments).toEqual([]);
});

it("refuses credentials that aren't for Stripe, even in a payment block", async () => {
  const options = { ...savedOptions, credentialsId: "smtp" };
  publishedBots = [{ ...publishedBots[0]!, options }];
  expect((await pay(options)).status).toBe(403);
  expect(payments).toEqual([]);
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
  expect(await pay(savedOptions)).toEqual({
    status: 400,
    body: {
      error: {
        name: "invalid_request_error amount",
        message: "Amount too small",
      },
    },
  });
});
