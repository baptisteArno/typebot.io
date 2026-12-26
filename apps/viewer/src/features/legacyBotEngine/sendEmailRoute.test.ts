import { beforeEach, expect, it, mock } from "bun:test";
import { createHash } from "node:crypto";
import type { NextApiRequest, NextApiResponse } from "next";

const auth = { user: "fixture-user", pass: "fixture-password" };
const operatorHost = "10.0.0.2";

let storedHost: string;
let resolvedAddress: string;
let sendMailError: Error | undefined;
let transports: object[] = [];
let savedLogs: { resultId: string; details: unknown }[] = [];

mock.module("node:dns/promises", () => ({
  lookup: async () => [{ address: resolvedAddress, family: 4 }],
}));
mock.module("@typebot.io/env", () => ({
  env: {
    SMTP_HOST: operatorHost,
    SMTP_PORT: 25,
    NEXT_PUBLIC_SMTP_FROM: "Typebot <bot@example.org>",
  },
}));
mock.module("@typebot.io/prisma", () => ({
  default: {
    credentials: { findUnique: async () => ({ data: "encrypted", iv: "iv" }) },
    log: {
      create: async ({ data }: { data: (typeof savedLogs)[number] }) =>
        savedLogs.push(data),
    },
  },
}));
mock.module("@typebot.io/credentials/decrypt", () => ({
  decrypt: async () => ({
    host: storedHost,
    port: 587,
    username: auth.user,
    password: auth.pass,
    from: { email: "sender@example.org" },
  }),
}));
mock.module(
  "@typebot.io/emails/transactional/DefaultBotNotificationEmail",
  () => ({
    renderDefaultBotNotificationEmail: async () => "",
  }),
);
mock.module("nodemailer", () => ({
  createTransport: (options: object) => {
    transports.push(options);
    return {
      sendMail: async () => {
        if (sendMailError) throw sendMailError;
        return {};
      },
    };
  },
  getTestMessageUrl: () => false,
}));

const { default: handler } = await import(
  "@/pages/api/typebots/[typebotId]/integrations/email"
);

const sendEmail = async (
  credentialsId: string,
  resultWriteKeyField: { resultWriteKey?: string } = {
    resultWriteKey: "write-key",
  },
) => {
  const response: { status?: number; body?: { message: string } } = {};
  const res = {
    getHeader: () => undefined,
    setHeader: () => {},
    status: (status: number) => {
      response.status = status;
      return res;
    },
    send: (body: { message: string }) => {
      response.body = body;
    },
    json: (body: { message: string }) => {
      response.body = body;
    },
  };
  await handler(
    {
      method: "POST",
      headers: {},
      query: { typebotId: "bot-id", resultId: "someone-elses-result" },
      body: {
        credentialsId,
        recipients: ["recipient@example.org"],
        body: "Hello",
        isCustomBody: true,
        ...resultWriteKeyField,
      },
    } as unknown as NextApiRequest,
    res as unknown as NextApiResponse,
  );
  return response;
};

beforeEach(() => {
  storedHost = "smtp.example.org";
  resolvedAddress = "8.8.8.8";
  sendMailError = undefined;
  transports = [];
  savedLogs = [];
});

it("doesn't connect to a private host stored in user credentials", async () => {
  resolvedAddress = "10.0.0.1";
  const response = await sendEmail("stored");
  expect(response.status).toBe(400);
  expect(response.body?.message).toStartWith(
    "The SMTP host is unknown or not allowed",
  );
  expect(transports).toEqual([]);
  expect(JSON.stringify(savedLogs)).not.toContain("10.0.0.1");
});

it("connects to the checked address of a public host", async () => {
  const response = await sendEmail("stored");
  expect(response.status).toBe(200);
  expect(transports).toMatchObject([
    { host: "8.8.8.8", servername: "smtp.example.org", port: 587, auth },
  ]);
  expect(JSON.stringify(savedLogs)).not.toContain(auth.pass);
});

it("leaves the instance's default SMTP host as its operator set it", async () => {
  const response = await sendEmail("default");
  expect(response.status).toBe(200);
  expect(transports).toMatchObject([{ host: operatorHost }]);
});

it("keeps only the SMTP code of a server error", async () => {
  sendMailError = Object.assign(new Error("Invalid login"), {
    responseCode: 535,
    response: `535 ${auth.pass}`,
  });
  const response = await sendEmail("stored");
  expect(response).toEqual({
    status: 500,
    body: { message: "Email not sent (SMTP 535)" },
  });
  expect(savedLogs[0]?.details).toContain(
    '"error":"Email not sent (SMTP 535)"',
  );
  expect(savedLogs[0]?.details).not.toContain(auth.pass);
});

it("logs only to the result whose write key the page sends", async () => {
  await sendEmail("stored");
  expect(savedLogs.map((log) => log.resultId)).toEqual([
    createHash("sha256").update("write-key").digest("hex"),
  ]);

  savedLogs = [];
  const response = await sendEmail("stored", {});
  expect(response.status).toBe(200);
  expect(savedLogs).toEqual([]);
});
