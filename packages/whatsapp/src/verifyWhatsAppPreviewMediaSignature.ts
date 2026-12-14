import { timingSafeEqual } from "node:crypto";
import { signWhatsAppPreviewMedia } from "./signWhatsAppPreviewMedia";

export const verifyWhatsAppPreviewMediaSignature = ({
  typebotId,
  mediaId,
  signature,
}: {
  typebotId: string;
  mediaId: string;
  signature: string;
}) => {
  const expectedSignature = Buffer.from(
    signWhatsAppPreviewMedia({ typebotId, mediaId }),
  );
  const receivedSignature = Buffer.from(signature);
  if (receivedSignature.length !== expectedSignature.length) return false;
  return timingSafeEqual(receivedSignature, expectedSignature);
};
