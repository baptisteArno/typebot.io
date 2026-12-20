type Transport = {
  host?: string;
  port?: number;
  secure?: boolean;
};

// Only include connection metadata. SMTP errors can echo the AUTH command.
export const getSmtpLogDetails = ({ host, port, secure }: Transport) => ({
  host,
  port,
  secure,
});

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
  return "Email not sent";
};
