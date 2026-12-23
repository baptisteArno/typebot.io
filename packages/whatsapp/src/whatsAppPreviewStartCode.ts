import { randomBytes } from "node:crypto";
import { startFromSchema } from "@typebot.io/chat-api/schemas";
import prisma from "@typebot.io/prisma";
import { z } from "zod";
import { canUserReadTypebot } from "./canUserReadTypebot";
import type { WhatsAppIncomingMessage } from "./schemas";

const START_CODE_IDENTIFIER = "whatsapp-preview-start";
const START_CODE_DURATION_MS = 24 * 60 * 60 * 1000;
const startMessagePattern = /^\s*Start preview ([0-9a-f]{32})\s*$/i;

const previewToStartSchema = z.object({
  userId: z.string(),
  typebotId: z.string(),
  startFrom: startFromSchema.optional(),
});
export type WhatsAppPreviewToStart = z.infer<typeof previewToStartSchema>;

export const createWhatsAppPreviewStartMessage = async (
  previewToStart: WhatsAppPreviewToStart,
) => {
  const code = randomBytes(16).toString("hex");
  await prisma.verificationToken.create({
    data: {
      identifier: START_CODE_IDENTIFIER,
      token: code,
      value: JSON.stringify(previewToStart),
      expires: new Date(Date.now() + START_CODE_DURATION_MS),
    },
  });
  return `Start preview ${code}`;
};

export const parseWhatsAppPreviewStartCode = (
  messages: WhatsAppIncomingMessage[],
) =>
  messages
    .map((message) =>
      message.type === "text"
        ? message.text.body.match(startMessagePattern)?.[1].toLowerCase()
        : undefined,
    )
    .findLast((code) => code !== undefined);

export const findWhatsAppPreviewToStart = async (code: string) => {
  const startCode = await prisma.verificationToken.findUnique({
    where: { token: code },
    select: { identifier: true, value: true, expires: true },
  });
  if (
    startCode?.identifier !== START_CODE_IDENTIFIER ||
    !startCode.value ||
    startCode.expires < new Date()
  )
    return;
  const previewToStart = previewToStartSchema.parse(
    JSON.parse(startCode.value),
  );
  const user = await prisma.user.findUnique({
    where: { id: previewToStart.userId },
    select: { id: true, email: true },
  });
  if (
    !user?.email ||
    !(await canUserReadTypebot(previewToStart.typebotId, {
      id: user.id,
      email: user.email,
    }))
  )
    return;
  return previewToStart;
};
