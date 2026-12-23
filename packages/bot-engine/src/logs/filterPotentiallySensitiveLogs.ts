import type { LogInSession } from "@typebot.io/logs/schemas";
import { paymentCheckErrorDescription } from "../blocks/inputs/payment/verifyPaymentReply";
import {
  webhookErrorDescription,
  webhookSuccessDescription,
} from "../blocks/integrations/httpRequest/executeHttpRequestBlock";
import {
  sendEmailErrorDescription,
  sendEmailSuccessDescription,
} from "../blocks/integrations/sendEmail/executeSendEmailBlock";

export const filterPotentiallySensitiveLogs = (log: LogInSession) =>
  ![
    webhookErrorDescription,
    webhookSuccessDescription,
    sendEmailErrorDescription,
    sendEmailSuccessDescription,
    paymentCheckErrorDescription,
  ].includes(log.description);
