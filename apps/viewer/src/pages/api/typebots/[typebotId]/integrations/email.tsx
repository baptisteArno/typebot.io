import type { Block } from "@typebot.io/blocks-core/schemas/schema";
import { IntegrationBlockType } from "@typebot.io/blocks-integrations/constants";
import {
  type SendEmailBlock,
  sendEmailOptionsSchema,
} from "@typebot.io/blocks-integrations/sendEmail/schema";
import { downloadAttachment } from "@typebot.io/bot-engine/blocks/integrations/sendEmail/downloadAttachment";
import {
  getSmtpErrorMessage,
  unusableSmtpHostMessage,
} from "@typebot.io/bot-engine/blocks/integrations/sendEmail/getSmtpErrorMessage";
import { saveErrorLog } from "@typebot.io/bot-engine/logs/saveErrorLog";
import { saveSuccessLog } from "@typebot.io/bot-engine/logs/saveSuccessLog";
import { decrypt } from "@typebot.io/credentials/decrypt";
import { getCredentials } from "@typebot.io/credentials/getCredentials";
import type { SmtpCredentials } from "@typebot.io/credentials/schemas";
import { renderDefaultBotNotificationEmail } from "@typebot.io/emails/transactional/DefaultBotNotificationEmail";
import { env } from "@typebot.io/env";
import {
  badRequest,
  forbidden,
  initMiddleware,
  methodNotAllowed,
} from "@typebot.io/lib/api/utils";
import { resolveSmtpHost } from "@typebot.io/lib/ssrf/resolveSmtpHost";
import { isEmpty, isNotDefined, omit } from "@typebot.io/lib/utils";
import { parseAnswers } from "@typebot.io/results/parseAnswers";
import type { ResultValues } from "@typebot.io/results/schemas/results";
import type { PublicTypebot } from "@typebot.io/typebot/schemas/publicTypebot";
import { z } from "@typebot.io/zod";
import Cors from "cors";
import type { NextApiRequest, NextApiResponse } from "next";
import { createTransport, getTestMessageUrl } from "nodemailer";
import addressparser from "nodemailer/lib/addressparser";
import type Mail from "nodemailer/lib/mailer";
import { findPublishedBotWithoutVersion } from "@/features/legacyBotEngine/findPublishedBotWithoutVersion";
import { isFilledFromTemplate } from "@/features/legacyBotEngine/isFilledFromTemplate";
import { getResultIdFromWriteKey } from "@/features/results/resultWriteKey";

// Nodemailer also accepts addresses as objects, so only strings may reach it.
const emailRequestSchema = sendEmailOptionsSchema.extend({
  fileUrls: z.string().nullish(),
  isCustomBody: z.boolean().nullish(),
  isBodyCode: z.boolean().nullish(),
});

type EmailRequest = z.infer<typeof emailRequestSchema>;

type BotOfEmail = Pick<PublicTypebot, "id" | "groups" | "variables">;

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
    const requestBody =
      typeof req.body === "string" ? JSON.parse(req.body) : req.body;
    const { resultValues, resultWriteKey } = requestBody as {
      resultValues: ResultValues;
      resultWriteKey?: string;
    };
    const parsedRequest = emailRequestSchema.safeParse(requestBody);
    if (!parsedRequest.success)
      return badRequest(
        res,
        "recipients, cc and bcc must be lists of texts, and the other fields texts",
      );
    const request = parsedRequest.data;
    const {
      credentialsId,
      recipients,
      body,
      subject,
      cc,
      bcc,
      replyTo,
      fileUrls,
    } = request;
    const resultId = getResultIdFromWriteKey(resultWriteKey);
    const { name: replyToName } = parseEmailRecipient(replyTo);

    if (!credentialsId)
      return res.status(404).send({ message: "Couldn't find credentials" });

    const publishedBot = await findPublishedBotWithoutVersion(typebotId);
    if (!publishedBot)
      return res.status(404).send({ message: "Couldn't find credentials" });
    const typebot = publishedBot as unknown as BotOfEmail;
    const blocksWithCredentials = typebot.groups
      .flatMap<Block>((group) => group.blocks)
      .filter(
        (block): block is SendEmailBlock =>
          block.type === IntegrationBlockType.EMAIL &&
          block.options?.credentialsId === credentialsId,
      );
    if (blocksWithCredentials.length === 0)
      return res.status(404).send({ message: "Couldn't find credentials" });
    const emailOptions = blocksWithCredentials.find(({ options }) =>
      isEmailOfBlock(request, options),
    )?.options;
    if (!emailOptions)
      return forbidden(
        res,
        "This email is not one the published bot sends. Refresh the page to start again.",
      );

    const { host, port, isTlsEnabled, username, password, from } =
      (await getEmailInfo(credentialsId, publishedBot.typebot.workspaceId)) ??
      {};
    if (!from)
      return res.status(404).send({ message: "Couldn't find credentials" });

    const transportConfig = {
      host,
      port,
      secure: isTlsEnabled ?? undefined,
    };

    const emailBody = await getEmailBody({
      body,
      isCustomBody: emailOptions.isCustomBody,
      isBodyCode: emailOptions.isBodyCode,
      typebot,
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
    const attachmentUrls =
      fileUrls?.split(", ").filter((url) => /^https?:\/\//i.test(url)) ?? [];
    const email: Mail.Options = {
      from: fromName ? `"${fromName}" <${from.email}>` : from.email,
      cc,
      bcc,
      to: recipients,
      replyTo,
      subject,
      attachments: attachmentUrls.map((path) => ({ path })),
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
      const info = await transporter.sendMail({
        ...email,
        attachments: await Promise.all(
          attachmentUrls.map((url) => downloadAttachment(url)),
        ),
        disableFileAccess: true,
        disableUrlAccess: true,
      });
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

const isEmailOfBlock = (
  request: EmailRequest,
  options: SendEmailBlock["options"],
) =>
  (!request.fileUrls || Boolean(options?.attachmentsVariableId)) &&
  (request.isCustomBody ?? null) === (options?.isCustomBody ?? null) &&
  (request.isBodyCode ?? null) === (options?.isBodyCode ?? null) &&
  (["subject", "body"] as const).every((field) =>
    isFilledFromTemplate(request[field] ?? "", options?.[field]),
  ) &&
  isAddressFilledFromTemplate(request.replyTo ?? "", options?.replyTo ?? "") &&
  (["recipients", "cc", "bcc"] as const).every((field) => {
    const addresses = request[field] ?? [];
    const templates = options?.[field] ?? [];
    return (
      addresses.length === templates.length &&
      templates.every((template, index) =>
        isAddressFilledFromTemplate(addresses[index], template),
      )
    );
  });

const wholeVariable = "{{variable}}";

// Nodemailer reads each text as a list, so a variable next to a saved address
// could add other ones. Only a whole variable may hold several addresses.
const isAddressFilledFromTemplate = (value: string, template: string) => {
  const savedAddresses = addressparser(
    template.replace(/\{\{.*?\}\}/g, wholeVariable),
    { flatten: true },
  ).map(({ address, name }) => address || name);
  return (
    isFilledFromTemplate(value, template) &&
    addressparser(value, { flatten: true })
      .filter(({ address }) => address)
      .every(({ address }) => {
        const index = savedAddresses.findIndex((saved) =>
          isFilledFromTemplate(address, saved),
        );
        if (index === -1) return false;
        if (savedAddresses[index] !== wholeVariable)
          savedAddresses.splice(index, 1);
        return true;
      })
  );
};

const getEmailInfo = async (
  credentialsId: string,
  workspaceId: string,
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
  const credentials = await getCredentials(credentialsId, workspaceId);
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
  typebot,
  resultValues,
}: {
  typebot: BotOfEmail;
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
