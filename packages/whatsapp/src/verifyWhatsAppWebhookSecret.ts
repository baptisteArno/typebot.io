import { timingSafeEqual } from "node:crypto";

export const verifyWhatsAppWebhookSecret = ({
  expectedSecret,
  receivedSecret,
}: {
  expectedSecret: string;
  receivedSecret: string | undefined;
}) => {
  if (!receivedSecret) return false;

  const expectedSecretBytes = new TextEncoder().encode(expectedSecret);
  const receivedSecretBytes = new TextEncoder().encode(receivedSecret);

  if (receivedSecretBytes.length !== expectedSecretBytes.length) return false;

  return timingSafeEqual(receivedSecretBytes, expectedSecretBytes);
};
