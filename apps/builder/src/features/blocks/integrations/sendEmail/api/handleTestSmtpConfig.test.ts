import { describe, expect, it, mock } from "bun:test";

process.env.SKIP_ENV_CHECK = "true";

const sendMail = mock();

mock.module("nodemailer", () => ({
  createTransport: () => ({ sendMail }),
}));

const { RejectedRequestORPCError } = await import(
  "@typebot.io/config/orpc/RejectedRequestORPCError"
);
const { handleTestSmtpConfig } = await import("./handleTestSmtpConfig");

const smtpConfig = {
  from: { email: "bot@example.com" },
  port: 587,
  username: "user",
  password: "password",
  host: "8.8.8.8",
  to: "not an address",
};

describe("handleTestSmtpConfig", () => {
  it("answers 400 with the SMTP server's reply when it rejects the email", async () => {
    sendMail.mockRejectedValue(
      Object.assign(
        new Error("Can't send mail - all recipients were rejected"),
        {
          code: "EENVELOPE",
          responseCode: 501,
          response: "501 Bad recipient address syntax",
        },
      ),
    );

    await expect(
      handleTestSmtpConfig({ input: smtpConfig }),
    ).rejects.toMatchObject({
      code: "BAD_REQUEST",
      status: 400,
      data: { details: "501 Bad recipient address syntax" },
    });
  });

  it("keeps an unexpected failure as a server error", async () => {
    sendMail.mockRejectedValue(new Error("Unexpected local failure"));

    const error = await handleTestSmtpConfig({ input: smtpConfig }).catch(
      (err) => err,
    );

    expect(error).not.toBeInstanceOf(RejectedRequestORPCError);
    expect(error.message).toBe("Unexpected local failure");
  });

  it("answers 400 for a malformed IP host", async () => {
    await expect(
      handleTestSmtpConfig({ input: { ...smtpConfig, host: "192.0.2.999" } }),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
  });

  it("answers 400 for a host it won't connect to", async () => {
    await expect(
      handleTestSmtpConfig({ input: { ...smtpConfig, host: "localhost" } }),
    ).rejects.toMatchObject({
      code: "BAD_REQUEST",
      message: "This SMTP host is invalid or not allowed",
    });
  });
});

it("guards real Nodemailer connections under Node", async () => {
  const build = await Bun.build({
    entrypoints: [
      new URL(
        "../../../../../../../../tests/smtp/connectionProbe.cjs",
        import.meta.url,
      ).pathname,
    ],
    target: "node",
    format: "cjs",
    plugins: [
      {
        name: "isolated-smtp-env",
        setup(builder) {
          builder.onResolve({ filter: /^@typebot\.io\/env$/ }, () => ({
            path: "env",
            namespace: "smtp-fixture",
          }));
          builder.onLoad({ filter: /.*/, namespace: "smtp-fixture" }, () => ({
            contents:
              'export const env = { NODE_ENV: "development", SSRF_ALLOWED_HOSTS: [] };',
            loader: "js",
          }));
        },
      },
    ],
  });
  expect(build.success, build.logs.join("\n")).toBe(true);
  const subprocess = Bun.spawn(["node", "--input-type=commonjs"], {
    stdin: new Blob([await build.outputs[0].text()]),
    stdout: "pipe",
    stderr: "pipe",
  });
  const [exitCode, stdout, stderr] = await Promise.all([
    subprocess.exited,
    new Response(subprocess.stdout).text(),
    new Response(subprocess.stderr).text(),
  ]);
  expect(exitCode, stderr).toBe(0);
  expect(stdout).toContain("4 messages captured locally");
}, 30_000);
