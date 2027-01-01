import { beforeEach, expect, it, mock } from "bun:test";
import { createHash } from "node:crypto";
import type { NextApiRequest, NextApiResponse } from "next";

const auth = { user: "fixture-user", pass: "fixture-password" };
const operatorHost = "10.0.0.2";

let storedHost: string;
let resolvedAddress: string;
let sendMailError: Error | undefined;
let transports: object[] = [];
let sentEmails: object[] = [];
let savedLogs: { resultId: string; details: unknown }[] = [];
let credentialsWorkspaceId: string;
let publishedBot: {
  version: string | null;
  isSuspended: boolean;
  isClosed: boolean;
  credentialsIds: string[];
  emailOptions: object | object[];
};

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
    credentials: {
      findUnique: async ({
        where,
      }: {
        where: { id: string; workspaceId?: string };
      }) =>
        where.workspaceId && where.workspaceId !== credentialsWorkspaceId
          ? null
          : {
              id: where.id,
              workspaceId: credentialsWorkspaceId,
              data: "encrypted",
              iv: "iv",
            },
    },
    publicTypebot: {
      findFirst: async ({
        where,
      }: {
        where: {
          version: null;
          typebot: { isClosed: boolean; workspace: { isSuspended: boolean } };
        };
      }) =>
        publishedBot.version === where.version &&
        publishedBot.isClosed === where.typebot.isClosed &&
        publishedBot.isSuspended === where.typebot.workspace.isSuspended
          ? {
              groups: [
                {
                  blocks: publishedBot.credentialsIds.flatMap((credentialsId) =>
                    [publishedBot.emailOptions].flat().map((options) => ({
                      type: "Email",
                      options: { ...options, credentialsId },
                    })),
                  ),
                },
              ],
              typebot: { workspaceId: "workspace" },
            }
          : null,
    },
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
      sendMail: async (email: object) => {
        sentEmails.push(email);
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

const sendEmail = async (credentialsId: string, body = {}) => {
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
        subject: "Order 42 received",
        body: "Hello",
        cc: [],
        bcc: [],
        isCustomBody: true,
        resultWriteKey: "write-key",
        ...body,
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
  sentEmails = [];
  savedLogs = [];
  credentialsWorkspaceId = "workspace";
  publishedBot = {
    version: null,
    isSuspended: false,
    isClosed: false,
    credentialsIds: ["stored", "default"],
    emailOptions: {
      recipients: ["recipient@example.org"],
      subject: "Order {{Order}} received",
      body: "Hello",
      isCustomBody: true,
      attachmentsVariableId: "files",
    },
  };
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
  const response = await sendEmail("stored", {
    resultWriteKey: undefined,
  });
  expect(response.status).toBe(200);
  expect(savedLogs).toEqual([]);
});

it.each([
  ["another workspace's", () => (credentialsWorkspaceId = "other"), "stored"],
  ["unused", () => (publishedBot.credentialsIds = ["default"]), "stored"],
  ["unused default", () => (publishedBot.credentialsIds = []), "default"],
  ["a versioned bot's", () => (publishedBot.version = "6"), "stored"],
  ["a closed bot's", () => (publishedBot.isClosed = true), "default"],
  ["a suspended bot's", () => (publishedBot.isSuspended = true), "default"],
])(
  "doesn't send with %s credentials",
  async (_name, arrange, credentialsId) => {
    arrange();
    const response = await sendEmail(credentialsId);
    expect(response).toEqual({
      status: 404,
      body: { message: "Couldn't find credentials" },
    });
    expect(transports).toEqual([]);
  },
);

it("sends the email of the block with the answers of the visitor", async () => {
  publishedBot.emailOptions = {
    recipients: ["{{Email}}"],
    subject: "Order {{Order}} received",
    body: "<p>Hi {{Name}}</p>",
    replyTo: "Shop <shop@example.org>",
    isCustomBody: true,
    isBodyCode: true,
  };
  const response = await sendEmail("stored", {
    recipients: ["jane@example.org"],
    body: "<p>Hi Jane</p>",
    replyTo: "Shop <shop@example.org>",
    isBodyCode: true,
  });
  expect(response.status).toBe(200);
  expect(sentEmails).toMatchObject([
    {
      to: ["jane@example.org"],
      subject: "Order 42 received",
      html: "<p>Hi Jane</p>",
    },
  ]);
});

it.each([
  ["another recipient", { recipients: ["someone-else@example.org"] }],
  ["an extra recipient", { bcc: ["someone-else@example.org"] }],
  ["another subject", { subject: "Your account is locked" }],
  ["another body", { body: "Hello, click here" }],
  ["another format", { isBodyCode: true }],
  ["another reply address", { replyTo: "someone-else@example.org" }],
])("doesn't send an email with %s than the block", async (_name, change) => {
  const response = await sendEmail("stored", change);
  expect(response.status).toBe(403);
  expect(response.body?.message).toStartWith("This email is not one");
  expect(transports).toEqual([]);
});

it("doesn't attach files when the block has no attachments", async () => {
  publishedBot.emailOptions = {
    ...publishedBot.emailOptions,
    attachmentsVariableId: undefined,
  };
  const response = await sendEmail("stored", {
    fileUrls: "http://93.184.216.34/report.pdf",
  });
  expect(response.status).toBe(403);
  expect(transports).toEqual([]);
});

it("doesn't send to addresses hidden in an object", async () => {
  const response = await sendEmail("stored", {
    recipients: {
      length: 1,
      0: "recipient@example.org",
      address: "someone-else@example.org",
    },
  });
  expect(response.status).toBe(400);
  expect(transports).toEqual([]);
});

it.each([
  ["{{Name}} <owner@example.org>", "Jane Doe <owner@example.org>"],
  ["order-{{Order number}}@example.org", "order-42@example.org"],
  ["owner@example.org, {{Email}}", "owner@example.org, jane@example.org"],
  ["{{Email}}", "jane@example.org, joe@example.org"],
])("sends to the addresses of %s", async (template, recipient) => {
  publishedBot.emailOptions = {
    ...publishedBot.emailOptions,
    recipients: [template],
  };
  const response = await sendEmail("stored", { recipients: [recipient] });
  expect(response.status).toBe(200);
  expect(sentEmails).toMatchObject([{ to: [recipient] }]);
});

it.each([
  [
    "{{Name}} <owner@example.org>",
    "else@example.com, Jane <owner@example.org>",
  ],
  ["{{Name}} <owner@example.org>", "<else@example.com> <owner@example.org>"],
  ["{{Name}} <owner@example.org>", "G: else@example.com; <owner@example.org>"],
  ["order-{{Order}}@example.org", "order-,else@example.com,a@example.org"],
  ["{{User}}@example.org", "jane@example.org, joe@example.org"],
])(
  "doesn't add recipients through a variable of %s",
  async (template, recipient) => {
    publishedBot.emailOptions = {
      ...publishedBot.emailOptions,
      recipients: [template],
    };
    const response = await sendEmail("stored", { recipients: [recipient] });
    expect(response.status).toBe(403);
    expect(transports).toEqual([]);
  },
);

it("picks the block whose body has the same format", async () => {
  publishedBot.emailOptions = [
    publishedBot.emailOptions,
    { ...publishedBot.emailOptions, isBodyCode: true },
  ];
  const response = await sendEmail("stored", { isBodyCode: true });
  expect(response.status).toBe(200);
  expect(sentEmails).toMatchObject([{ html: "Hello", text: undefined }]);
});

it("downloads attachments itself and skips paths", async () => {
  const { response, requestedUrls } = await sendEmailWithFiles(
    "/etc/hostname, http://93.184.216.34/report.pdf",
  );
  expect(response.status).toBe(200);
  expect(requestedUrls).toEqual(["http://93.184.216.34/report.pdf"]);
  expect(sentEmails).toMatchObject([
    {
      attachments: [
        { filename: "report.pdf", content: Buffer.from("content") },
      ],
      disableFileAccess: true,
      disableUrlAccess: true,
    },
  ]);
});

it("doesn't send an email whose attachment is on a private host", async () => {
  const { response, requestedUrls } = await sendEmailWithFiles(
    "http://10.0.0.1/report.pdf",
  );
  expect(response.status).toBe(500);
  expect(requestedUrls).toEqual([]);
  expect(sentEmails).toEqual([]);
});

const sendEmailWithFiles = async (fileUrls: string) => {
  const requestedUrls: string[] = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = Object.assign(
    async (input: Parameters<typeof fetch>[0]) => {
      requestedUrls.push(input instanceof Request ? input.url : String(input));
      return new Response("content");
    },
    { preconnect: () => {} },
  );
  try {
    const response = await sendEmail("default", { fileUrls });
    return { response, requestedUrls };
  } finally {
    globalThis.fetch = originalFetch;
  }
};
