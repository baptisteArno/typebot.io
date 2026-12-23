import { ORPCError } from "@orpc/server";
import type { SendEmailBlock } from "@typebot.io/blocks-integrations/sendEmail/schema";
import type {
  SessionState,
  TypebotInSession,
} from "@typebot.io/chat-session/schemas";
import { decrypt } from "@typebot.io/credentials/decrypt";
import { getCredentials } from "@typebot.io/credentials/getCredentials";
import type { SmtpCredentials } from "@typebot.io/credentials/schemas";
import { renderDefaultBotNotificationEmail } from "@typebot.io/emails/transactional/DefaultBotNotificationEmail";
import { env } from "@typebot.io/env";
import { parseUnknownError } from "@typebot.io/lib/parseUnknownError";
import { resolveSmtpHost } from "@typebot.io/lib/ssrf/resolveSmtpHost";
import {
  byId,
  isDefined,
  isEmpty,
  isNotDefined,
  omit,
} from "@typebot.io/lib/utils";
import type { LogInSession } from "@typebot.io/logs/schemas";
import { parseAnswers } from "@typebot.io/results/parseAnswers";
import type { AnswerInSessionState } from "@typebot.io/results/schemas/answers";
import type { SessionStore } from "@typebot.io/runtime-session-store";
import { findUniqueVariable } from "@typebot.io/variables/findUniqueVariable";
import { parseVariables } from "@typebot.io/variables/parseVariables";
import type { Variable } from "@typebot.io/variables/schemas";
import { createTransport } from "nodemailer";
import type Mail from "nodemailer/lib/mailer/index";
import type { ExecuteIntegrationResponse } from "../../../types";
import { defaultFrom, defaultTransportOptions } from "./constants";
import { parseEmailAttachments } from "./parseEmailAttachments";

export const sendEmailSuccessDescription = "Email successfully sent";
export const sendEmailErrorDescription = "Email not sent";

const maxEmailSending = 5;

export const executeSendEmailBlock = async ({
  state,
  sessionStore,
  block,
}: {
  state: SessionState;
  sessionStore: SessionStore;
  block: SendEmailBlock;
}): Promise<ExecuteIntegrationResponse> => {
  const logs: LogInSession[] = [];
  const { options } = block;
  if (!state.typebotsQueue[0]) throw new Error("No typebot in queue");
  const {
    typebot: { id, variables },
    resultId,
    answers,
  } = state.typebotsQueue[0];
  const isPreview = !resultId;
  if (isPreview)
    return {
      outgoingEdgeId: block.outgoingEdgeId,
      logs: [
        {
          status: "info",
          description: "Emails are not sent in preview mode",
        },
      ],
    };

  const bodyUniqueVariable = findUniqueVariable(variables)(
    options?.body,
  )?.value;
  const body = bodyUniqueVariable
    ? stringifyUniqueVariableValueAsHtml(bodyUniqueVariable)
    : parseVariables(options?.body ?? "", {
        variables,
        sessionStore,
        isInsideHtml: !options?.isBodyCode,
      });

  if (!options?.recipients)
    return { outgoingEdgeId: block.outgoingEdgeId, logs };

  if (!options.credentialsId) {
    logs.push({
      status: "error",
      description:
        "No credentials found, make sure to configure your SMTP provider properly",
    });
    return { outgoingEdgeId: block.outgoingEdgeId, logs };
  }

  if (sessionStore.getEmailSendingCount() >= maxEmailSending)
    throw new ORPCError("FORBIDDEN", {
      message: "Attempt to send more than 5 emails",
    });
  try {
    const sendEmailLogs = await sendEmail({
      typebot: { id, variables },
      answers,
      credentialsId: options.credentialsId,
      recipients: options.recipients.map((recipient) =>
        parseVariables(recipient, { variables, sessionStore }),
      ),
      subject: options.subject
        ? parseVariables(options.subject, { variables, sessionStore })
        : undefined,
      body,
      cc: options.cc
        ? options.cc.map((recipient) =>
            parseVariables(recipient, { variables, sessionStore }),
          )
        : undefined,
      bcc: options.bcc
        ? options.bcc.map((recipient) =>
            parseVariables(recipient, { variables, sessionStore }),
          )
        : undefined,
      replyTo: options.replyTo
        ? parseVariables(options.replyTo, { variables, sessionStore })
        : undefined,
      uploadOwnerId:
        state.typebotsQueue.findLast((entry) => entry.resultId === resultId)
          ?.typebot.id ?? id,
      fileUrls: getFileUrls(variables)(options.attachmentsVariableId),
      isCustomBody: options.isCustomBody,
      isBodyCode: options.isBodyCode,
      workspaceId: state.workspaceId,
      resultId,
      sessionStore,
    });
    if (sendEmailLogs) logs.push(...sendEmailLogs);
  } catch (err) {
    logs.push(await parseUnknownError({ err, context: "While sending email" }));
  }

  sessionStore.incrementEmailSendingCount();

  return { outgoingEdgeId: block.outgoingEdgeId, logs };
};

const sendEmail = async ({
  typebot,
  answers,
  credentialsId,
  recipients,
  body,
  subject,
  cc,
  bcc,
  replyTo,
  isBodyCode,
  isCustomBody,
  fileUrls,
  uploadOwnerId,
  workspaceId,
  resultId,
  sessionStore,
}: {
  credentialsId: string;
  recipients: string[];
  body: string | undefined;
  subject: string | undefined;
  cc: string[] | undefined;
  bcc: string[] | undefined;
  replyTo: string | undefined;
  isBodyCode: boolean | undefined;
  isCustomBody: boolean | undefined;
  typebot: Pick<TypebotInSession, "id" | "variables">;
  answers: AnswerInSessionState[];
  fileUrls?: string | string[];
  uploadOwnerId: string;
  workspaceId: string;
  resultId: string;
  sessionStore: SessionStore;
}): Promise<LogInSession[] | undefined> => {
  const logs: LogInSession[] = [];
  const { name: replyToName } = parseEmailRecipient(replyTo);

  const { host, port, isTlsEnabled, username, password, from } =
    (await getEmailInfo(credentialsId, workspaceId)) ?? {};
  if (!from) return;

  const transportConfig = {
    host,
    port,
    secure: isTlsEnabled ?? undefined,
  };

  const emailBody = await getEmailBody({
    body,
    isCustomBody,
    isBodyCode,
    typebot,
    answersInSession: answers,
  });

  if (!emailBody) {
    logs.push({
      description: sendEmailErrorDescription,
      details: JSON.stringify({
        error: "No email body found",
        transportConfig,
        recipients,
        subject,
        cc,
        bcc,
        replyTo,
        emailBody,
      }),
    });
    return logs;
  }
  const fromName = isEmpty(replyToName) ? from.name : replyToName;
  const email: Mail.Options = {
    from: fromName ? `"${fromName}" <${from.email}>` : from.email,
    cc,
    bcc,
    to: recipients,
    replyTo,
    subject,
    attachments: await parseEmailAttachments({
      fileUrls,
      typebotId: uploadOwnerId,
      resultId,
    }),
    disableFileAccess: true,
    ...emailBody,
  };

  const hash = JSON.stringify(email);
  if (sessionStore.getPrevHash() && sessionStore.getPrevHash() === hash)
    throw new ORPCError("FORBIDDEN", {
      message: "Attempt to send the same email twice",
    });
  sessionStore.setPrevHash(hash);

  // The instance's own SMTP server is set by its operator and may be private.
  const destination =
    credentialsId === "default"
      ? { host }
      : await resolveSmtpHost(host ?? "").catch(() => undefined);
  if (!destination) {
    logs.push({
      status: "error",
      description: sendEmailErrorDescription,
      details: JSON.stringify({
        error: unusableSmtpHostMessage,
        transportConfig,
        email,
      }),
    });
    return logs;
  }

  try {
    const transporter = createTransport({
      ...transportConfig,
      ...destination,
      auth: { user: username, pass: password },
    });
    await transporter.sendMail(email);
    logs.push({
      status: "success",
      description: sendEmailSuccessDescription,
      details: JSON.stringify({
        transportConfig,
        email,
      }),
    });
  } catch (err) {
    logs.push({
      status: "error",
      description: sendEmailErrorDescription,
      details: JSON.stringify({
        error: getSmtpErrorMessage(err),
        transportConfig,
        email,
      }),
    });
  }

  return logs;
};

// Deliberately the same for an unknown and a refused host.
const unusableSmtpHostMessage =
  "The SMTP host is unknown or not allowed. Check its name and use a public SMTP server, or one your instance administrator allows.";

// Deliberately the same for every failure without an SMTP error code.
const noSmtpErrorCodeMessage =
  "No error code from the SMTP server. Check the SMTP host, port and TLS setting, then the recipients and attachments.";

// SMTP servers can echo authentication data in their replies.
const getSmtpErrorMessage = (error: unknown) => {
  if (
    error &&
    typeof error === "object" &&
    "responseCode" in error &&
    typeof error.responseCode === "number" &&
    Number.isInteger(error.responseCode) &&
    error.responseCode >= 400 &&
    error.responseCode < 600
  )
    return `${sendEmailErrorDescription} (SMTP ${error.responseCode})`;
  return noSmtpErrorCodeMessage;
};

const getEmailInfo = async (
  credentialsId: string,
  workspaceId: string,
): Promise<SmtpCredentials["data"] | undefined> => {
  if (credentialsId === "default")
    return {
      host: defaultTransportOptions.host,
      port: defaultTransportOptions.port,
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
  answersInSession,
}: {
  typebot: Pick<TypebotInSession, "id" | "variables">;
  answersInSession: AnswerInSessionState[];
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
    variables: typebot.variables,
    answers: answersInSession,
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

  const namedRecipientMatch = recipient.match(
    /^(?<name>[^<]+)<(?<email>[^>]+)>$/,
  );
  const email = namedRecipientMatch?.groups?.email?.trim();
  const name = namedRecipientMatch?.groups?.name?.trim().replaceAll('"', "");

  if (email)
    return {
      name,
      email,
    };

  return {
    email: recipient,
  };
};

const getFileUrls =
  (variables: Variable[]) =>
  (variableId: string | undefined): string | string[] | undefined => {
    const fileUrls = variables.find(byId(variableId))?.value;
    if (!fileUrls) return;
    if (typeof fileUrls === "string") return fileUrls;
    return fileUrls.filter(isDefined);
  };

const stringifyUniqueVariableValueAsHtml = (
  value: Variable["value"],
): string => {
  if (!value) return "";
  if (typeof value === "string") return value.replace(/\n/g, "<br />");
  return value.map(stringifyUniqueVariableValueAsHtml).join("<br />");
};
