import { RejectedRequestORPCError } from "@typebot.io/config/orpc/RejectedRequestORPCError";
import { resolveSmtpHost } from "@typebot.io/lib/ssrf/resolveSmtpHost";
import type { ToastErrorData } from "@typebot.io/lib/toastErrorData";
import { createTransport } from "nodemailer";
import { z } from "zod";

export const testSmtpConfigInputSchema = z.object({
  from: z.object({
    email: z.string().optional(),
    name: z.string().optional(),
  }),
  port: z.int().min(1).max(65535),
  isTlsEnabled: z.boolean().optional(),
  username: z.string(),
  password: z.string(),
  host: z.string(),
  to: z.string(),
});

export const handleTestSmtpConfig = async ({
  input,
}: {
  input: z.infer<typeof testSmtpConfigInputSchema>;
}) => {
  const { from, port, isTlsEnabled, username, password, host, to } = input;
  // A numeric host prevents Nodemailer DNS/cache/fallback and reconnect paths
  // from selecting a different address. STARTTLS upgrades the same socket.
  const destination = await resolveSmtpHost(host).catch((err) => {
    if (!isCallerSmtpHostError(err)) throw err;
    throw new RejectedRequestORPCError("BAD_REQUEST", {
      message: "This SMTP host is invalid or not allowed",
      cause: err,
    });
  });
  try {
    const transporter = createTransport({
      ...destination,
      port,
      secure: isTlsEnabled ?? undefined,
      auth: {
        user: username,
        pass: password,
      },
    });
    const info = await transporter.sendMail({
      from: from.name ? `"${from.name}" <${from.email}>` : from.email,
      to,
      subject: "Your SMTP configuration is working 🤩",
      text: "This email has been sent to test out your SMTP config.\n\nIf your read this then it has been successful.🚀",
    });
    return { message: "Email sent!", info };
  } catch (err) {
    if (!isSmtpServerError(err)) throw err;
    throw new RejectedRequestORPCError("BAD_REQUEST", {
      message: "We couldn't send the test email with your configuration",
      data: {
        // Nodemailer keeps the SMTP server's own reply, such as
        // "501 Bad recipient address syntax", on `response`.
        details:
          "response" in err && typeof err.response === "string"
            ? err.response
            : err.message,
      } satisfies ToastErrorData,
      cause: err,
    });
  }
};

// The destination policy throws plain errors; a malformed or unknown host is
// the caller's typo, while other resolver failures, such as EAI_AGAIN, are ours.
const callerSmtpHostErrorCodes = ["ERR_INVALID_URL", "ENOTFOUND", "ENODATA"];

const isCallerSmtpHostError = (err: unknown) =>
  err instanceof Error &&
  (!("code" in err) ||
    (typeof err.code === "string" &&
      callerSmtpHostErrorCodes.includes(err.code)));

// Nodemailer codes for failures of the caller's SMTP server: refused
// credentials or recipients, broken connections, TLS or protocol errors.
const smtpServerErrorCodes = [
  "EAUTH",
  "ENOAUTH",
  "EENVELOPE",
  "EMESSAGE",
  "ECONNECTION",
  "ETIMEDOUT",
  "ESOCKET",
  "ETLS",
  "EREQUIRETLS",
  "EPROTOCOL",
];

const isSmtpServerError = (err: unknown): err is Error & { code: string } =>
  err instanceof Error &&
  "code" in err &&
  typeof err.code === "string" &&
  smtpServerErrorCodes.includes(err.code);
