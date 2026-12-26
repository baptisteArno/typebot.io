import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { sendEmailBlockSchema } from "@typebot.io/blocks-integrations/sendEmail/schema";
import { sessionStateSchema } from "@typebot.io/chat-session/schemas";
import { env } from "@typebot.io/env";
import { getFileTempUrl } from "@typebot.io/lib/s3/getFileTempUrl";
import { SessionStore } from "@typebot.io/runtime-session-store";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const fileContent = "fixture-file-content";
const encodedFileContent = Buffer.from(fileContent).toString("base64");

vi.mock("isolated-vm", () => ({ default: {}, Isolate: class {} }));
vi.mock("@typebot.io/prisma", () => ({ default: {} }));
vi.mock("./constants", () => ({
  defaultFrom: { email: "sender@example.org" },
  defaultTransportOptions: { host: "smtp.example.org", port: 587, auth: {} },
}));
vi.mock("@typebot.io/lib/s3/getFileTempUrl", () => ({
  getFileTempUrl: vi.fn(async () => "http://10.0.0.5/signed"),
}));
vi.mock("../../../queries/getTypebotWorkspaceId", () => ({
  getTypebotWorkspaceId: async () => "workspace",
}));
let sentMessages: string[] = [];
vi.mock("nodemailer", async (importOriginal) => {
  const { createTransport } =
    await importOriginal<typeof import("nodemailer")>();
  return {
    createTransport: () => {
      const transport = createTransport({
        streamTransport: true,
        buffer: true,
      });
      return {
        sendMail: async (email: Parameters<typeof transport.sendMail>[0]) => {
          const { message } = await transport.sendMail(email);
          sentMessages.push(message.toString());
        },
      };
    },
  };
});

const { executeSendEmailBlock } = await import("./executeSendEmailBlock");

const fetchMock = vi.fn(
  async (..._args: Parameters<typeof fetch>) => new Response(fileContent),
);
let directory: string;

beforeEach(() => {
  sentMessages = [];
  fetchMock.mockClear();
  vi.mocked(getFileTempUrl).mockClear();
  vi.stubGlobal("fetch", fetchMock);
  directory = mkdtempSync(join(tmpdir(), "email-attachment-"));
});

afterEach(() => {
  vi.unstubAllGlobals();
  rmSync(directory, { recursive: true });
});

const sendEmailWithAttachment = (value: string | string[]) =>
  executeSendEmailBlock({
    block: sendEmailBlockSchema.parse({
      id: "email",
      type: "Email",
      options: {
        credentialsId: "default",
        recipients: ["recipient@example.org"],
        body: "Hello",
        attachmentsVariableId: "files",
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
            variables: [{ id: "files", name: "Files", value }],
          },
        },
      ],
    }),
    sessionStore: new SessionStore(),
  });

it.each(["", "file://"])(
  "never attaches a file of the server (%s)",
  async (prefix) => {
    const path = join(directory, "server-file.txt");
    writeFileSync(path, fileContent);
    const { logs } = await sendEmailWithAttachment(prefix + path);
    expect(logs?.[0]?.status).toBe("error");
    expect(sentMessages).toEqual([]);
  },
);

it.each([
  "http://10.0.0.1/file.txt",
  "HTTP://127.0.0.1/file.txt",
  "http://169.254.169.254/file.txt",
])("doesn't download an attachment from %s", async (url) => {
  const { logs } = await sendEmailWithAttachment(url);
  expect(logs?.[0]?.status).toBe("error");
  expect(fetchMock).not.toHaveBeenCalled();
  expect(sentMessages).toEqual([]);
});

it("doesn't follow an attachment redirected to a private address", async () => {
  fetchMock.mockResolvedValueOnce(
    new Response(null, {
      status: 302,
      headers: { location: "http://10.0.0.1/file.txt" },
    }),
  );
  const { logs } = await sendEmailWithAttachment("http://93.184.216.34/a.txt");
  expect(logs?.[0]?.status).toBe("error");
  expect(fetchMock).toHaveBeenCalledTimes(1);
  expect(sentMessages).toEqual([]);
});

it("attaches public files and only logs their URLs", async () => {
  const url = "http://93.184.216.34/files/report.pdf?signature=1";
  const { logs } = await sendEmailWithAttachment([url, "data:text/plain,hi"]);
  expect(logs?.[0]?.status).toBe("success");
  expect(sentMessages[0]).toContain("filename=report.pdf");
  expect(sentMessages[0]).toContain("Content-Type: application/pdf");
  expect(sentMessages[0]).toContain(encodedFileContent);
  expect(sentMessages[0]).toContain(Buffer.from("hi").toString("base64"));
  expect(JSON.parse(logs?.[0]?.details ?? "{}").email.attachments[0]).toEqual({
    path: url,
  });
  expect(logs?.[0]?.details).not.toContain(encodedFileContent);
});

it("doesn't send the error page of a missing file", async () => {
  fetchMock.mockResolvedValueOnce(new Response("Not found", { status: 404 }));
  const { logs } = await sendEmailWithAttachment("http://93.184.216.34/a.txt");
  expect(logs?.[0]?.status).toBe("error");
  expect(sentMessages).toEqual([]);
});

it.each([
  ["report.pdf", "report.pdf"],
  ["blocks/block/report.pdf", "blocks/block/report.pdf"],
  ["blocks/block/Q1%20r%C3%A9sum%C3%A9.pdf", "blocks/block/Q1 résumé.pdf"],
  ["blocks/block/100%25.pdf", "blocks/block/100%.pdf"],
  ["blocks/block/Q1 100%.pdf", "blocks/block/Q1 100%.pdf"],
])("attaches the bot's own private upload %s", async (urlPath, storedPath) => {
  const { logs } = await sendEmailWithAttachment(
    `${env.NEXTAUTH_URL}/api/typebots/bot/results/result/${urlPath}`,
  );
  expect(getFileTempUrl).toHaveBeenCalledWith({
    key: `private/workspaces/workspace/typebots/bot/results/result/${storedPath}`,
    expires: 600,
  });
  expect(logs?.[0]?.status).toBe("success");
  expect(sentMessages[0]).toContain(encodedFileContent);
});
