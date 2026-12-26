import type { SendEmailBlock } from "@typebot.io/blocks-integrations/sendEmail/schema";
import {
  getSmtpErrorMessage,
  unusableSmtpHostMessage,
} from "@typebot.io/bot-engine/blocks/integrations/sendEmail/getSmtpErrorMessage";
import { saveErrorLog } from "@typebot.io/bot-engine/logs/saveErrorLog";
import { saveSuccessLog } from "@typebot.io/bot-engine/logs/saveSuccessLog";
import { decrypt } from "@typebot.io/credentials/decrypt";
import type { SmtpCredentials } from "@typebot.io/credentials/schemas";
import { renderDefaultBotNotificationEmail } from "@typebot.io/emails/transactional/DefaultBotNotificationEmail";
import { env } from "@typebot.io/env";
import {
  badRequest,
  initMiddleware,
  methodNotAllowed,
} from "@typebot.io/lib/api/utils";
import { resolveSmtpHost } from "@typebot.io/lib/ssrf/resolveSmtpHost";
import { isDefined, isEmpty, isNotDefined, omit } from "@typebot.io/lib/utils";
import prisma from "@typebot.io/prisma";
import { parseAnswers } from "@typebot.io/results/parseAnswers";
import type { ResultValues } from "@typebot.io/results/schemas/results";
import type { PublicTypebot } from "@typebot.io/typebot/schemas/publicTypebot";
import Cors from "cors";
import type { NextApiRequest, NextApiResponse } from "next";
import { createTransport, getTestMessageUrl } from "nodemailer";
import type Mail from "nodemailer/lib/mailer";
import { getResultIdFromWriteKey } from "@/features/results/resultWriteKey";

const cors = initMiddleware(Cors());

const defaultTransportOptions = {
  host: env.SMTP_HOST,
  port: env.SMTP_PORT,
  secure: env.SMTP_SECURE,
  ignoreTLS: env.SMTP_IGNORE_TLS,
  auth: {
    user: env.SMTP_USERNAME,
    pass: env.SMTP_PASSWORD,
  },
};

const defaultFrom = {
  name: env.NEXT_PUBLIC_SMTP_FROM?.split(" <")[0].replace(/"/g, ""),
  email: env.NEXT_PUBLIC_SMTP_FROM?.match(/<(.*)>/)?.pop(),
};

const handler = async (req: NextApiRequest, res: NextApiResponse) => {
  await cors(req, res);
  if (req.method === "POST") {
    const typebotId = req.query.typebotId as string;
    const {
      credentialsId,
      recipients,
      body,
      subject,
      cc,
      bcc,
      replyTo,
      isBodyCode,
      isCustomBody,
      resultValues,
      fileUrls,
      resultWriteKey,
    } = (
      typeof req.body === "string" ? JSON.parse(req.body) : req.body
    ) as SendEmailBlock["options"] & {
      resultValues: ResultValues;
      fileUrls?: string;
      resultWriteKey?: string;
    };
    const resultId = getResultIdFromWriteKey(resultWriteKey);
    const { name: replyToName } = parseEmailRecipient(replyTo);

    if (!credentialsId)
      return res.status(404).send({ message: "Couldn't find credentials" });

    const { host, port, isTlsEnabled, username, password, from } =
      (await getEmailInfo(credentialsId)) ?? {};
    if (!from)
      return res.status(404).send({ message: "Couldn't find credentials" });

    const transportConfig = {
      host,
      port,
      secure: isTlsEnabled ?? undefined,
    };

    const emailBody = await getEmailBody({
      body,
      isCustomBody,
      isBodyCode,
      typebotId,
      resultValues,
    });

    if (!emailBody) {
      await saveErrorLog({
        resultId,
        message: "Email not sent",
        details: {
          transportConfig,
          recipients,
          subject,
          cc,
          bcc,
          replyTo,
          emailBody,
        },
      });
      return res.status(404).send({ message: "Couldn't find email body" });
    }
    const fromName = isEmpty(replyToName) ? from.name : replyToName;
    const email: Mail.Options = {
      from: fromName ? `"${fromName}" <${from.email}>` : from.email,
      cc,
      bcc,
      to: recipients,
      replyTo,
      subject,
      attachments: fileUrls
        ?.split(", ")
        .map((url) => (url.startsWith("http") ? { path: url } : undefined))
        .filter(isDefined),
      ...emailBody,
    };

    // The instance's own SMTP server is set by its operator and may be private.
    const destination =
      credentialsId === "default"
        ? { host }
        : await resolveSmtpHost(host ?? "").catch(() => undefined);
    if (!destination) {
      await saveErrorLog({
        resultId,
        message: "Email not sent",
        details: { transportConfig, email, error: unusableSmtpHostMessage },
      });
      return badRequest(res, unusableSmtpHostMessage);
    }

    try {
      const transporter = createTransport({
        ...transportConfig,
        ...destination,
        auth: { user: username, pass: password },
      });
      const info = await transporter.sendMail(email);
      await saveSuccessLog({
        resultId,
        message: "Email successfully sent",
        details: {
          transportConfig,
          email,
        },
      });
      return res.status(200).send({
        message: "Email sent!",
        info,
        previewUrl: getTestMessageUrl(info),
      });
    } catch (err) {
      await saveErrorLog({
        resultId,
        message: "Email not sent",
        details: {
          transportConfig,
          email,
          error: getSmtpErrorMessage(err),
        },
      });
      return res.status(500).send({
        message: getSmtpErrorMessage(err),
      });
    }
  }
  return methodNotAllowed(res);
};

const getEmailInfo = async (
  credentialsId: string,
): Promise<SmtpCredentials["data"] | undefined> => {
  if (credentialsId === "default")
    return {
      host: defaultTransportOptions.host,
      port: defaultTransportOptions.port as number,
      username: defaultTransportOptions.auth.user,
      password: defaultTransportOptions.auth.pass,
      isTlsEnabled: undefined,
      from: defaultFrom,
    };
  const credentials = await prisma.credentials.findUnique({
    where: { id: credentialsId },
  });
  if (!credentials) return;
  return (await decrypt(
    credentials.data,
    credentials.iv,
  )) as SmtpCredentials["data"];
};

const getEmailBody = async ({
  body,
  isCustomBody,
  isBodyCode,
  typebotId,
  resultValues,
}: {
  typebotId: string;
  resultValues: ResultValues;
} & Pick<
  NonNullable<SendEmailBlock["options"]>,
  "isCustomBody" | "isBodyCode" | "body"
>): Promise<{ html?: string; text?: string } | undefined> => {
  if (isCustomBody || (isNotDefined(isCustomBody) && !isEmpty(body)))
    return {
      html: isBodyCode ? body : undefined,
      text: !isBodyCode ? body : undefined,
    };
  const typebot = (await prisma.publicTypebot.findUnique({
    where: { typebotId },
  })) as unknown as PublicTypebot;
  if (!typebot) return;
  const answers = parseAnswers({
    answers: (resultValues as any).answers.map((answer: any) => ({
      key:
        (answer.variableId
          ? typebot.variables.find(
              (variable) => variable.id === answer.variableId,
            )?.name
          : typebot.groups.find((group) =>
              group.blocks.find((block) => block.id === answer.blockId),
            )?.title) ?? "",
      value: answer.content,
    })),
    variables: resultValues.variables,
  });
  return {
    html: await renderDefaultBotNotificationEmail({
      resultsUrl: `${env.NEXTAUTH_URL}/typebots/${typebot.id}/results`,
      answers: omit(answers, "submittedAt"),
    }),
  };
};

const parseEmailRecipient = (
  recipient?: string,
): { email?: string; name?: string } => {
  if (!recipient) return {};
  if (recipient.includes("<")) {
    const [name, email] = recipient.split("<");
    return {
      name: name.replace(/>/g, "").trim().replace(/"/g, ""),
      email: email.replace(">", "").trim(),
    };
  }
  return {
    email: recipient,
  };
};

export default handler;
