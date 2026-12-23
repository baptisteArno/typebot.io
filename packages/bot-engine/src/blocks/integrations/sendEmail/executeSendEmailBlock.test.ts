import {
  afterAll,
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  mock,
  spyOn,
} from "bun:test";
import type { LookupAddress, LookupAllOptions } from "node:dns";
import * as dns from "node:dns/promises";
import { sendEmailBlockSchema } from "@typebot.io/blocks-integrations/sendEmail/schema";
import { sessionStateSchema } from "@typebot.io/chat-session/schemas";
import { env } from "@typebot.io/env";
import { SessionStore } from "@typebot.io/runtime-session-store";

const auth = { user: "fixture-user", pass: "fixture-password" };
const connection = { host: "smtp.example.org", port: 587 };

mock.module("@typebot.io/prisma", () => ({ default: {} }));
mock.module("./constants", () => ({
  defaultFrom: { email: "sender@example.org" },
  defaultTransportOptions: { ...connection, auth },
}));
let storedSmtpCredentials: { host?: string; port: number };
mock.module("@typebot.io/credentials/getCredentials", () => ({
  getCredentials: async () => ({ data: "encrypted", iv: "iv" }),
}));
mock.module("@typebot.io/credentials/decrypt", () => ({
  decrypt: async () => ({
    ...storedSmtpCredentials,
    username: auth.user,
    password: auth.pass,
    from: { email: "sender@example.org" },
  }),
}));
const sendMail = mock(async () => {});
let transports: { host?: string; servername?: string; port?: number }[] = [];
mock.module("nodemailer", () => ({
  createTransport: ({
    auth: transportAuth,
    host,
    servername,
    port,
  }: {
    auth: typeof auth;
    host?: string;
    servername?: string;
    port?: number;
  }) => {
    expect(transportAuth).toEqual(auth);
    transports.push({ host, servername, port });
    return { sendMail };
  },
}));

const { executeSendEmailBlock } = await import("./executeSendEmailBlock");
const { filterPotentiallySensitiveLogs } = await import(
  "../../../logs/filterPotentiallySensitiveLogs"
);

const dnsLookupAll: {
  lookup: (
    hostname: string,
    options: LookupAllOptions,
  ) => Promise<LookupAddress[]>;
} = dns;
const lookup = spyOn(dnsLookupAll, "lookup");
const answerDnsWith = (address: string) => async () => [
  { address, family: address.includes(":") ? 6 : 4 },
];

beforeEach(() => {
  transports = [];
  storedSmtpCredentials = { ...connection };
  lookup.mockReset();
  lookup.mockImplementation(answerDnsWith("8.8.8.8"));
});

afterEach(() => {
  Object.assign(env, { SSRF_ALLOWED_HOSTS: undefined });
});

afterAll(() => {
  lookup.mockRestore();
});

const parseLoggedError = (logs: Awaited<ReturnType<typeof runEmail>>["logs"]) =>
  JSON.parse(logs?.[0]?.details ?? "{}").error;

const runEmail = (credentialsId = "default") =>
  executeSendEmailBlock({
    block: sendEmailBlockSchema.parse({
      id: "email",
      type: "Email",
      options: {
        credentialsId,
        recipients: ["recipient@example.org"],
        body: "Hello",
      },
    }),
    state: sessionStateSchema.parse({
      version: "3",
      workspaceId: "workspace",
      typebotsQueue: [
        {
          resultId: "result",
          answers: [],
          typebot: {
            id: "bot",
            version: "6.1",
            groups: [],
            events: [
              { id: "start", type: "start", graphCoordinates: { x: 0, y: 0 } },
            ],
            edges: [],
            variables: [],
          },
        },
      ],
    }),
    sessionStore: new SessionStore(),
  });

describe("Send email logs", () => {
  it("uses credentials for delivery but only logs connection metadata", async () => {
    const { logs } = await runEmail();
    expect(logs?.[0]?.status).toBe("success");
    expect(JSON.parse(logs?.[0]?.details ?? "{}").transportConfig).toEqual(
      connection,
    );
    expect(JSON.stringify(logs)).not.toContain(auth.user);
    expect(JSON.stringify(logs)).not.toContain(auth.pass);
  });

  it("keeps the SMTP code without copying credentials echoed by the server", async () => {
    sendMail.mockRejectedValueOnce(
      Object.assign(new Error(auth.pass), { responseCode: 535 }),
    );
    const { logs } = await runEmail();
    expect(logs?.[0]?.status).toBe("error");
    expect(logs?.[0]?.details).toContain("SMTP 535");
    expect(JSON.stringify(logs)).not.toContain(auth.user);
    expect(JSON.stringify(logs)).not.toContain(auth.pass);
  });

  it("drops arbitrary error payloads and non-numeric response codes", async () => {
    sendMail.mockRejectedValueOnce({
      responseCode: "535 " + auth.user,
      config: { auth },
    });
    const { logs } = await runEmail();
    expect(logs?.[0]?.status).toBe("error");
    expect(JSON.stringify(logs)).not.toContain(auth.user);
    expect(JSON.stringify(logs)).not.toContain(auth.pass);
  });
});

describe("Send email destination", () => {
  it.each([
    "127.0.0.1",
    "10.0.0.1",
    "169.254.169.254",
    "[::1]",
    "localhost",
    "",
    undefined,
  ])("doesn't connect to the stored host %p", async (host) => {
    storedSmtpCredentials = { host, port: 587 };
    const { logs } = await runEmail("stored");
    expect(transports).toEqual([]);
    expect(logs?.[0]?.status).toBe("error");
    expect(parseLoggedError(logs)).toStartWith(
      "The SMTP host is unknown or not allowed",
    );
  });

  it("connects to the address it checked when the DNS answer changes", async () => {
    lookup
      .mockImplementationOnce(answerDnsWith("8.8.8.8"))
      .mockImplementation(answerDnsWith("10.0.0.1"));
    const { logs } = await runEmail("stored");
    expect(logs?.[0]?.status).toBe("success");
    expect(transports).toEqual([
      { host: "8.8.8.8", servername: connection.host, port: connection.port },
    ]);

    const { logs: nextLogs } = await runEmail("stored");
    expect(nextLogs?.[0]?.status).toBe("error");
    expect(transports).toHaveLength(1);
  });

  it("sends through a private host the instance allows, without logging its address", async () => {
    Object.assign(env, { SSRF_ALLOWED_HOSTS: [connection.host] });
    lookup.mockImplementation(answerDnsWith("10.0.0.1"));
    const { logs } = await runEmail("stored");
    expect(logs?.[0]?.status).toBe("success");
    expect(transports[0]?.host).toBe("10.0.0.1");
    expect(JSON.parse(logs?.[0]?.details ?? "{}").transportConfig).toEqual(
      connection,
    );
    expect(JSON.stringify(logs)).not.toContain("10.0.0.1");
  });

  it("leaves the instance's default SMTP host as its operator set it", async () => {
    lookup.mockImplementation(answerDnsWith("10.0.0.1"));
    const { logs } = await runEmail();
    expect(logs?.[0]?.status).toBe("success");
    expect(transports).toEqual([{ ...connection, servername: undefined }]);
  });

  it("logs the same error for a refused and an unknown host, hidden from visitors", async () => {
    lookup.mockImplementation(answerDnsWith("10.0.0.1"));
    const { logs: refusedHostLogs } = await runEmail("stored");
    const unknownHostLogs = [];
    for (const code of ["ENOTFOUND", "EAI_AGAIN"]) {
      lookup.mockImplementation(async () => {
        throw Object.assign(new Error(code), { code });
      });
      unknownHostLogs.push((await runEmail("stored")).logs);
    }
    expect(refusedHostLogs?.[0]?.status).toBe("error");
    expect(unknownHostLogs).toEqual([refusedHostLogs, refusedHostLogs]);
    expect(refusedHostLogs?.filter(filterPotentiallySensitiveLogs)).toEqual([]);
  });

  it("logs the same hint whatever kept the server from replying", async () => {
    const errors = [];
    for (const [code, message] of [
      ["ESOCKET", "connect ECONNREFUSED 8.8.8.8:587"],
      ["ETIMEDOUT", "Connection timeout"],
      ["EPROTOCOL", "Invalid greeting. response=fixture-banner"],
      [undefined, "Unexpected socket close"],
    ]) {
      sendMail.mockRejectedValueOnce(
        Object.assign(new Error(message), { code }),
      );
      errors.push(parseLoggedError((await runEmail("stored")).logs));
    }
    expect(errors).toEqual(
      Array(4).fill(
        "No error code from the SMTP server. Check the SMTP host, port and TLS setting, then the recipients and attachments.",
      ),
    );
  });
});
