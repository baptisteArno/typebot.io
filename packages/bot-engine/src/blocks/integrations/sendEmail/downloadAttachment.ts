import { safeFetch } from "@typebot.io/lib/safeFetch";
import type Mail from "nodemailer/lib/mailer/index";

// Nodemailer would open the URL itself, without the destination policy.
export const downloadAttachment = async (
  url: string,
  fetchFile: (url: string) => Promise<Response> = safeFetch,
): Promise<Mail.Attachment> => {
  const response = await fetchFile(url);
  if (!response.ok) {
    await response.body?.cancel();
    throw new Error("Couldn't download the email attachment");
  }
  return {
    filename: url.split("/").pop()?.split("?").shift() || undefined,
    content: Buffer.from(await response.arrayBuffer()),
  };
};
