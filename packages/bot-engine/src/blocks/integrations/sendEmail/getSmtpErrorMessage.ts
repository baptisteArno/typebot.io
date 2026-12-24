// Deliberately the same for an unknown and a refused host.
export const unusableSmtpHostMessage =
  "The SMTP host is unknown or not allowed. Check its name and use a public SMTP server, or one your instance administrator allows.";

// Deliberately the same for every failure without an SMTP error code.
const noSmtpErrorCodeMessage =
  "No error code from the SMTP server. Check the SMTP host, port and TLS setting, then the recipients and attachments.";

// SMTP servers can echo authentication data in their replies.
export const getSmtpErrorMessage = (error: unknown) => {
  if (
    error &&
    typeof error === "object" &&
    "responseCode" in error &&
    typeof error.responseCode === "number" &&
    Number.isInteger(error.responseCode) &&
    error.responseCode >= 400 &&
    error.responseCode < 600
  )
    return `Email not sent (SMTP ${error.responseCode})`;
  return noSmtpErrorCodeMessage;
};
