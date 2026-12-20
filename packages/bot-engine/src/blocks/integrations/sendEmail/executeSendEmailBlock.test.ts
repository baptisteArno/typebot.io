import { describe, expect, it, mock } from "bun:test";
import { sendEmailBlockSchema } from "@typebot.io/blocks-integrations/sendEmail/schema";
import { sessionStateSchema } from "@typebot.io/chat-session/schemas";
import { SessionStore } from "@typebot.io/runtime-session-store";

const auth = { user: "fixture-user", pass: "fixture-password" };
const connection = { host: "smtp.example.org", port: 587 };

mock.module("./constants", () => ({
  defaultFrom: { email: "sender@example.org" },
  defaultTransportOptions: { ...connection, auth },
}));
const sendMail = mock(async () => {});
mock.module("nodemailer", () => ({
  createTransport: (options: { auth: typeof auth }) => {
    expect(options.auth).toEqual(auth);
    return { sendMail };
  },
}));

const { executeSendEmailBlock } = await import("./executeSendEmailBlock");

const runEmail = () =>
  executeSendEmailBlock({
    block: sendEmailBlockSchema.parse({
      id: "email",
      type: "Email",
      options: {
        credentialsId: "default",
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
