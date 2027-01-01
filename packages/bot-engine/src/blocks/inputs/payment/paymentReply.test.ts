import type { Message } from "@typebot.io/chat-api/schemas";
import {
  type SessionState,
  sessionStateSchema,
} from "@typebot.io/chat-session/schemas";
import { isDefined } from "@typebot.io/lib/utils";
import { SessionStore } from "@typebot.io/runtime-session-store";
import { beforeEach, describe, expect, it, vi } from "vitest";

type FakePaymentIntent = {
  id: string;
  client_secret: string;
  status: string;
  amount: number;
  currency: string;
  created: number;
};

const savedAt = new Date("2026-01-01T12:00:00.400Z");
const savedAtInSeconds = Math.floor(savedAt.getTime() / 1000);

let paymentIntentsByKey: Record<string, FakePaymentIntent[]> = {};
let isStripeDown = false;
let isStripeDownAfterNextCall = false;
let credentials: object | null;

const addPaymentIntent = (
  overrides: Partial<FakePaymentIntent> = {},
  secretKey = "test-key",
) => {
  paymentIntentsByKey[secretKey] ??= [];
  const paymentIntents = paymentIntentsByKey[secretKey];
  const id = overrides.id ?? `pi_${paymentIntents.length + 1}`;
  const paymentIntent = {
    id,
    client_secret: `${id}_secret`,
    status: "requires_payment_method",
    amount: 1000,
    currency: "usd",
    created: savedAtInSeconds,
    ...overrides,
  };
  paymentIntents.push(paymentIntent);
  return paymentIntent;
};

class FakeStripe {
  constructor(private secretKey: string) {}
  private get own() {
    if (isStripeDown) throw new Error("Stripe is unreachable");
    if (isStripeDownAfterNextCall) isStripeDown = true;
    return paymentIntentsByKey[this.secretKey] ?? [];
  }
  paymentIntents = {
    create: async ({
      amount,
      currency,
    }: {
      amount: number;
      currency: string;
    }) => {
      this.own;
      return addPaymentIntent(
        { amount, currency: currency.toLowerCase() },
        this.secretKey,
      );
    },
    retrieve: async (id: string) => {
      const paymentIntent = this.own.find((intent) => intent.id === id);
      if (!paymentIntent) throw new Error(`No such payment_intent: '${id}'`);
      return paymentIntent;
    },
    list: ({ created }: { created: { gte: number; lte: number } }) => ({
      autoPagingToArray: async () =>
        this.own.filter(
          (intent) =>
            intent.created >= created.gte && intent.created <= created.lte,
        ),
    }),
  };
}

vi.mock("isolated-vm", () => ({ default: {}, Isolate: class {} }));
vi.mock("stripe", () => ({ default: FakeStripe }));
vi.mock("@typebot.io/credentials/getCredentials", () => ({
  getCredentials: async () => credentials,
}));
vi.mock("@typebot.io/credentials/decrypt", () => ({
  decrypt: async () => ({
    live: { secretKey: "live-key", publicKey: "live-public-key" },
    test: { secretKey: "test-key", publicKey: "test-public-key" },
  }),
}));
vi.mock("@typebot.io/prisma", () => ({
  default: {
    chatSession: { findUnique: async () => ({ updatedAt: savedAt }) },
    typebot: {
      findUnique: async ({ where }: { where: object }) =>
        JSON.stringify(where).includes('"editor"') ? { id: "bot" } : null,
    },
  },
}));

const { continueBotFlow } = await import("../../../continueBotFlow");
const { startBotFlow } = await import("../../../startBotFlow");

const paymentForm = (paymentIntentId: string) => ({
  id: "payment",
  type: "payment input",
  runtimeOptions: { paymentIntentSecret: `${paymentIntentId}_secret` },
});
const checkPaymentButton = {
  id: "payment",
  type: "choice input",
  options: { isMultipleChoice: false },
};
const failedMessage = "Payment failed. Please, try again.";
const unconfirmedMessage =
  "Your payment is not confirmed yet. Please check again in a moment.";

beforeEach(() => {
  paymentIntentsByKey = {};
  isStripeDown = false;
  isStripeDownAfterNextCall = false;
  credentials = { data: "", iv: "" };
});

describe("reply to a payment input", () => {
  for (const status of [
    "requires_payment_method",
    "requires_confirmation",
    "requires_action",
  ])
    it(`shows the same form again while the payment is ${status}`, async () => {
      const state = await displayPayment();
      paymentIntentsByKey["test-key"][0].status = status;

      const response = await reply(state, "Success");

      expect(textOf(response)).toEqual([failedMessage]);
      expect(response.input).toMatchObject(paymentForm("pi_1"));
      expect(paymentIntentsByKey["test-key"]).toHaveLength(1);
    });

  it("continues once the payment succeeded", async () => {
    const state = await displayPayment();
    paymentIntentsByKey["test-key"][0].status = "succeeded";

    const response = await reply(state, "Success");

    expect(textOf(response)).toEqual(["Thank you!"]);
    expect(response.newSessionState.typebotsQueue[0].answers).toEqual([
      { key: "Shop", value: "Success" },
    ]);
  });

  it("accepts the payment made on the form shown after a refused one", async () => {
    const { newSessionState } = await reply(await displayPayment(), "fail");
    paymentIntentsByKey["test-key"][0].status = "succeeded";

    expect(textOf(await reply(newSessionState, "Success"))).toEqual([
      "Thank you!",
    ]);
  });

  it("does not continue with the payment of another session", async () => {
    const state = await displayPayment();
    addPaymentIntent({ status: "succeeded" });

    expect(textOf(await reply(state, "Success"))).toEqual([failedMessage]);
  });

  it("does not continue with the payment of another block", async () => {
    const { newSessionState } = await displayPaymentThenReply("Success", {
      secondBlock: { id: "payment-2", type: "payment input", options },
    });

    const response = await reply(newSessionState, "Success");

    expect(response.input).toMatchObject({
      id: "payment-2",
      runtimeOptions: { paymentIntentSecret: "pi_2_secret" },
    });
    expect(textOf(response)).toEqual([failedMessage]);
  });

  it("asks for a new payment when the bot comes back to the block", async () => {
    const { newSessionState, input } = await displayPaymentThenReply(
      "Success",
      {
        secondBlock: {
          id: "jump",
          type: "Jump",
          options: { groupId: "shop", blockId: "payment" },
        },
      },
    );

    expect(input).toMatchObject(paymentForm("pi_2"));
    expect(textOf(await reply(newSessionState, "Success"))).toEqual([
      failedMessage,
    ]);
  });

  it("does not continue without a reply", async () => {
    const state = await displayPayment();
    paymentIntentsByKey["test-key"][0].status = "succeeded";

    const response = await continueBotFlow(undefined, flowParams(state));

    expect(response.input).toMatchObject(checkPaymentButton);
  });
});

describe("payment that Stripe has not settled", () => {
  it("offers to check again instead of a new form, then continues once it succeeded", async () => {
    const state = await displayPayment();
    paymentIntentsByKey["test-key"][0].status = "processing";

    const response = await reply(state, "Success");

    expect(textOf(response)).toEqual([unconfirmedMessage]);
    expect(response.input).toMatchObject(checkPaymentButton);
    paymentIntentsByKey["test-key"][0].status = "succeeded";
    expect(textOf(await reply(response.newSessionState, "Success"))).toEqual([
      "Thank you!",
    ]);
  });

  it("keeps the visitor on the block while Stripe is unreachable", async () => {
    const state = await displayPayment();
    paymentIntentsByKey["test-key"][0].status = "succeeded";
    isStripeDown = true;

    const response = await reply(state, "Success");

    expect(textOf(response)).toEqual([unconfirmedMessage]);
    expect(response.input).toMatchObject(checkPaymentButton);
    expect(response.logs?.[0].details).toContain("Stripe is unreachable");
    isStripeDown = false;
    expect(textOf(await reply(response.newSessionState, "Success"))).toEqual([
      "Thank you!",
    ]);
  });

  it("tells the creator when the Stripe account was removed", async () => {
    const state = await displayPayment();
    credentials = null;

    const response = await reply(state, "Success");

    expect(textOf(response)).toEqual([unconfirmedMessage]);
    expect(response.logs).toMatchObject([
      { status: "error", details: expect.stringContaining("not found") },
    ]);
  });
});

describe("payment input shown again by an event", () => {
  it("continues with the original payment after On Reply returns to the block", async () => {
    const { newSessionState: state } = await start({ event: "reply" });
    paymentIntentsByKey["test-key"][0].status = "succeeded";

    const response = await reply(state, "Success");

    expect(textOf(response)).toEqual(["Event", "Thank you!"]);
    expect(paymentIntentsByKey["test-key"]).toHaveLength(1);
  });

  it("continues after On Reply returns to the block even if Stripe became unreachable meanwhile", async () => {
    const { newSessionState: state } = await start({ event: "reply" });
    paymentIntentsByKey["test-key"][0].status = "succeeded";
    isStripeDownAfterNextCall = true;

    expect(textOf(await reply(state, "Success"))).toEqual([
      "Event",
      "Thank you!",
    ]);
  });

  it("stays on the block when On Reply returns to an unpaid payment", async () => {
    const { newSessionState: state } = await start({ event: "reply" });

    const response = await reply(state, "Success");

    expect(textOf(response)).toEqual(["Event", failedMessage]);
    expect(response.input).toMatchObject(paymentForm("pi_1"));
  });

  it("shows the same form when On Invalid Reply returns to the block", async () => {
    const { newSessionState: state } = await start({ event: "invalidReply" });

    const response = await reply(state, "Success");

    expect(textOf(response)).toEqual(["Event"]);
    expect(response.input).toMatchObject(paymentForm("pi_1"));
  });

  for (const event of ["reply", "invalidReply"] as const)
    it(`does not resume the parent bot when the ${event} event of a linked bot ends without Return`, async () => {
      const { newSessionState: state } = await start({
        event,
        isLinked: true,
        isReturning: false,
      });

      const response = await reply(state, "Success");

      expect(textOf(response)).toEqual(["Event"]);
      expect(response.input).toBeUndefined();
    });

  it("resumes the parent bot when the On Reply event of a paid linked bot ends without Return", async () => {
    const { newSessionState: state } = await start({
      event: "reply",
      isLinked: true,
      isReturning: false,
    });
    paymentIntentsByKey["test-key"][0].status = "succeeded";

    expect(textOf(await reply(state, "Success"))).toEqual([
      "Event",
      "Parent bot",
    ]);
  });

  it("lets On Reply go through another group of the same bot before it returns to the block", async () => {
    const { newSessionState: state } = await start({
      event: "reply",
      isLinked: true,
      eventBlockBeforeLast: {
        id: "link-to-helper",
        type: "Typebot link",
        options: { typebotId: "current", groupId: "helper" },
      },
    });
    paymentIntentsByKey["test-key"][0].status = "succeeded";

    expect(textOf(await reply(state, "Success"))).toEqual([
      "Event",
      "Helper",
      "Thank you!",
      "Parent bot",
    ]);
  });

  it("asks for a new payment when On Reply sends a visitor who paid back to the block without Return", async () => {
    const { newSessionState: state } = await start({
      event: "reply",
      isReturning: false,
      eventLastBlock: {
        id: "jump",
        type: "Jump",
        options: { groupId: "shop", blockId: "payment" },
      },
    });
    paymentIntentsByKey["test-key"][0].status = "succeeded";

    const response = await reply(state, "Success");

    expect(textOf(response)).toEqual(["Event"]);
    expect(response.input).toMatchObject(paymentForm("pi_2"));
  });

  it("resumes the parent bot once the payment of a linked bot succeeded", async () => {
    const { newSessionState: state } = await start({ isLinked: true });
    paymentIntentsByKey["test-key"][0].status = "succeeded";

    expect(textOf(await reply(state, "Success"))).toEqual([
      "Thank you!",
      "Parent bot",
    ]);
  });

  it("asks for a new payment when the amount changed", async () => {
    const { newSessionState: state } = await start({ event: "command" });
    paymentIntentsByKey["test-key"][0].status = "succeeded";
    state.typebotsQueue[0].typebot.variables[0].value = "20";

    const response = await continueBotFlow(
      { type: "command", command: "help" },
      flowParams(state),
    );

    expect(response.input).toMatchObject(paymentForm("pi_2"));
    expect(paymentIntentsByKey["test-key"][1].amount).toBe(2000);
  });
});

describe("session whose payment form was shown by an earlier version", () => {
  const displayWithEarlierVersion = async () => {
    const { pendingPayment, ...state } = await displayPayment();
    return state;
  };

  it("does not resume the parent bot after a failed payment when the Invalid Reply event ends without Return", async () => {
    const { newSessionState } = await start({
      event: "invalidReply",
      isLinked: true,
      isReturning: false,
    });
    const { pendingPayment, ...state } = newSessionState;

    expect(textOf(await reply(state, "fail"))).toEqual(["Event"]);
  });

  it("does not resume the parent bot when a command ends without Return before the payment", async () => {
    const { newSessionState } = await start({
      event: "command",
      isLinked: true,
      isReturning: false,
    });
    const { pendingPayment, ...state } = newSessionState;

    const response = await continueBotFlow(
      { type: "command", command: "help" },
      flowParams(state),
    );

    expect(textOf(response)).toEqual(["Event"]);
  });

  it("continues when the payment created with the session succeeded", async () => {
    const state = await displayWithEarlierVersion();
    paymentIntentsByKey["test-key"][0].status = "succeeded";
    addPaymentIntent({ created: savedAtInSeconds - 60 });
    addPaymentIntent({ amount: 500 });

    expect(textOf(await reply(state, "Success"))).toEqual(["Thank you!"]);
  });

  it("shows the same form again when that payment is not made", async () => {
    const response = await reply(await displayWithEarlierVersion(), "Success");

    expect(textOf(response)).toEqual([failedMessage]);
    expect(response.input).toMatchObject(paymentForm("pi_1"));
  });

  it("does not continue when only one of two possible payments succeeded, and keeps checking both", async () => {
    const state = await displayWithEarlierVersion();
    const otherPayment = addPaymentIntent({ status: "succeeded" });

    const response = await reply(state, "Success");

    expect(textOf(response)).toEqual([unconfirmedMessage]);
    expect(response.input).toMatchObject(checkPaymentButton);
    expect(
      response.newSessionState.pendingPayment?.possiblePaymentIntentIds,
    ).toEqual(["pi_1", otherPayment.id]);
    expect(textOf(await reply(response.newSessionState, "Success"))).toEqual([
      unconfirmedMessage,
    ]);
  });

  it("does not give a form shown to someone else when two possible payments are not made", async () => {
    const state = await displayWithEarlierVersion();
    addPaymentIntent();

    const response = await reply(state, "Success");

    expect(response.input).toMatchObject(paymentForm("pi_3"));
  });

  it("does not continue when no payment matches", async () => {
    const state = await displayWithEarlierVersion();
    paymentIntentsByKey = {};

    const response = await reply(state, "Success");

    expect(textOf(response)).toEqual([unconfirmedMessage]);
    expect(response.logs?.[0].description).toContain("Check in Stripe");
  });

  it("does not search payments for WhatsApp, which cannot display the form", async () => {
    const state = await displayWithEarlierVersion();
    paymentIntentsByKey["test-key"][0].status = "succeeded";

    const response = await reply(
      { ...state, whatsApp: { contact: { name: "", phoneNumber: "" } } },
      "Success",
    );

    expect(textOf(response)).toEqual([unconfirmedMessage]);
  });

  it("fails the reply when Stripe cannot be searched, then continues on the next one", async () => {
    const state = await displayWithEarlierVersion();
    isStripeDown = true;

    await expect(reply(state, "Success")).rejects.toThrow(
      "Stripe is unreachable",
    );
    isStripeDown = false;
    paymentIntentsByKey["test-key"][0].status = "succeeded";
    expect(textOf(await reply(state, "Success"))).toEqual(["Thank you!"]);
  });
});

describe("preview by someone who can't edit the bot", () => {
  const previewUserId = "reader";
  const skipPaymentButton = {
    ...checkPaymentButton,
    items: [{ content: "Continue without paying", value: "Success" }],
  };
  beforeEach(() => {
    isStripeDown = true;
  });

  it("goes on without calling Stripe", async () => {
    const { input, newSessionState } = await start({ previewUserId });

    expect(input).toMatchObject(skipPaymentButton);
    expect(textOf(await reply(newSessionState, "Success"))).toEqual([
      "Thank you!",
    ]);
  });

  it("shows the button again after a failed reply", async () => {
    const { newSessionState } = await start({ previewUserId });

    const response = await reply(newSessionState, "fail");

    expect(response.input).toMatchObject(skipPaymentButton);
  });

  it("waits again when the bot comes back to the block", async () => {
    const { newSessionState } = await start({
      previewUserId,
      secondBlock: {
        id: "jump",
        type: "Jump",
        options: { groupId: "shop", blockId: "payment" },
      },
    });

    const response = await reply(newSessionState, "Success");

    expect(response.input).toMatchObject(skipPaymentButton);
  });

  it("continues after On Reply returns to the block", async () => {
    const { newSessionState } = await start({ previewUserId, event: "reply" });

    expect(textOf(await reply(newSessionState, "Success"))).toEqual([
      "Event",
      "Thank you!",
    ]);
  });

  it("does not need a valid price", async () => {
    const { input } = await start({ previewUserId, amount: "not a price" });

    expect(input).toMatchObject(skipPaymentButton);
  });

  it("resumes the parent bot when On Reply ends without Return after they lost edit access", async () => {
    isStripeDown = false;
    const { newSessionState } = await start({
      event: "reply",
      isLinked: true,
      isReturning: false,
    });
    isStripeDown = true;

    expect(
      textOf(await reply({ ...newSessionState, previewUserId }, "Success")),
    ).toEqual(["Event", "Parent bot"]);
  });

  it("continues from a form shown while they could edit the bot", async () => {
    isStripeDown = false;
    const state = await displayPayment();
    isStripeDown = true;

    expect(textOf(await reply({ ...state, previewUserId }, "Success"))).toEqual(
      ["Thank you!"],
    );
  });
});

it("creates and shows the live payment in a published bot", async () => {
  const { input } = await start({ resultId: "result" });

  expect(input).toMatchObject({
    runtimeOptions: {
      paymentIntentSecret: "pi_1_secret",
      publicKey: "live-public-key",
      amountLabel: "$10.00",
    },
  });
  expect(paymentIntentsByKey["live-key"]).toHaveLength(1);
});

it("shows the form when the conversation starts with a message", async () => {
  const response = await start({}, { type: "text", text: "Hello" });

  expect(textOf(response)).toEqual([]);
  expect(response.input).toMatchObject(paymentForm("pi_1"));
});

const options = { credentialsId: "stripe", amount: "{{Amount}}" };

type BotParams = {
  event?: "reply" | "invalidReply" | "command";
  secondBlock?: object;
  resultId?: string;
  previewUserId?: string;
  amount?: string;
  isLinked?: boolean;
  isReturning?: boolean;
  eventBlockBeforeLast?: object;
  eventLastBlock?: object;
};

const start = (params: BotParams = {}, message?: Message) => {
  const state = buildState(params);
  return startBotFlow({
    version: 2,
    message,
    state,
    textBubbleContentFormat: "markdown",
    sessionStore: new SessionStore(),
  });
};

const displayPayment = async () => (await start()).newSessionState;

const displayPaymentThenReply = async (text: string, params: BotParams) => {
  const { newSessionState } = await start(params);
  paymentIntentsByKey["test-key"][0].status = "succeeded";
  return reply(newSessionState, text);
};

const flowParams = (state: SessionState) => ({
  sessionId: "session",
  version: 2 as const,
  // The session is stored as JSON between two replies
  state: sessionStateSchema.parse(JSON.parse(JSON.stringify(state))),
  textBubbleContentFormat: "markdown" as const,
  sessionStore: new SessionStore(),
});

const reply = (state: SessionState, text: string) =>
  continueBotFlow({ type: "text", text }, flowParams(state));

const textOf = ({
  messages,
}: Awaited<ReturnType<typeof continueBotFlow>>): unknown[] =>
  messages.map((message) =>
    message.type === "text" && message.content.type === "markdown"
      ? message.content.markdown
      : message,
  );

const textBubble = (id: string, text: string) => ({
  id,
  type: "text",
  content: { richText: [{ type: "p", children: [{ text }] }] },
});

const parentTypebotInQueue = {
  answers: [],
  typebot: {
    id: "parent",
    version: "6.1",
    variables: [],
    groups: [
      {
        id: "parent-group",
        title: "Parent",
        graphCoordinates: { x: 0, y: 0 },
        blocks: [textBubble("parent-text", "Parent bot")],
      },
    ],
    events: [{ id: "start", type: "start", graphCoordinates: { x: 0, y: 0 } }],
    edges: [
      {
        id: "parent-edge",
        from: { blockId: "link" },
        to: { groupId: "parent-group" },
      },
    ],
  },
};

const buildState = ({
  event,
  secondBlock,
  resultId,
  previewUserId = "editor",
  amount = "10",
  isLinked = false,
  isReturning = true,
  eventLastBlock = isReturning ? { id: "return", type: "Return" } : undefined,
  eventBlockBeforeLast,
}: BotParams) =>
  sessionStateSchema.parse({
    version: "3",
    workspaceId: "workspace",
    previewUserId: resultId ? undefined : previewUserId,
    typebotsQueue: [
      {
        resultId,
        answers: [],
        queuedEdgeIds: isLinked ? ["parent-edge"] : undefined,
        typebot: {
          id: "bot",
          version: "6.1",
          variables: [{ id: "amount", name: "Amount", value: amount }],
          groups: [
            {
              id: "shop",
              title: "Shop",
              graphCoordinates: { x: 0, y: 0 },
              blocks: [
                { id: "payment", type: "payment input", options },
                secondBlock ?? textBubble("thanks", "Thank you!"),
              ],
            },
            {
              id: "helper",
              title: "Helper",
              graphCoordinates: { x: 0, y: 0 },
              blocks: [textBubble("helper-text", "Helper")],
            },
            {
              id: "event-group",
              title: "Event",
              graphCoordinates: { x: 0, y: 0 },
              blocks: [
                textBubble("event-text", "Event"),
                ...[eventBlockBeforeLast, eventLastBlock].filter(isDefined),
              ],
            },
          ],
          events: [
            {
              id: "start",
              type: "start",
              graphCoordinates: { x: 0, y: 0 },
              outgoingEdgeId: "start-edge",
            },
            ...(event
              ? [
                  {
                    id: "event",
                    type: event,
                    graphCoordinates: { x: 0, y: 0 },
                    outgoingEdgeId: "event-edge",
                    options:
                      event === "command" ? { command: "help" } : undefined,
                  },
                ]
              : []),
          ],
          edges: [
            {
              id: "start-edge",
              from: { eventId: "start" },
              to: { groupId: "shop" },
            },
            {
              id: "event-edge",
              from: { eventId: "event" },
              to: { groupId: "event-group" },
            },
          ],
        },
      },
      ...(isLinked ? [parentTypebotInQueue] : []),
    ],
  });
