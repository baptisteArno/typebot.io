import { ORPCError } from "@orpc/server";
import { LogicBlockType } from "@typebot.io/blocks-logic/constants";
import { getSession } from "@typebot.io/chat-session/queries/getSession";
import { env } from "@typebot.io/env";
import { parseGroups } from "@typebot.io/groups/helpers/parseGroups";
import { byId } from "@typebot.io/lib/utils";
import prisma from "@typebot.io/prisma";
import type { Prisma } from "@typebot.io/prisma/types";
import { isTypebotVersionAtLeastV6 } from "@typebot.io/schemas/helpers/isTypebotVersionAtLeastV6";
import { isReadTypebotForbidden } from "@typebot.io/typebot/helpers/isReadTypebotForbidden";
import { getWhatsAppPreviewSessionId } from "@typebot.io/whatsapp/getWhatsAppPreviewSessionId";
import { normalizeWhatsAppPreviewPhoneNumber } from "@typebot.io/whatsapp/normalizeWhatsAppPreviewPhoneNumber";
import { resumeWhatsAppFlow } from "@typebot.io/whatsapp/resumeWhatsAppFlow";
import { z } from "zod";
import { signWhatsAppWebhookResponse } from "./signWhatsAppWebhookResponse";

export const executeTestWebhookWhatsAppInputSchema = z.object({
  params: z.object({
    typebotId: z.string(),
    blockId: z.string(),
    phone: z.string().transform(normalizeWhatsAppPreviewPhoneNumber),
  }),
  body: z.unknown(),
});

type Context = {
  user: Pick<Prisma.User, "email" | "id">;
};

export const handleExecuteTestWebhookWhatsApp = async ({
  input: {
    params: { typebotId, blockId, phone },
    body,
  },
  context: { user },
}: {
  input: z.infer<typeof executeTestWebhookWhatsAppInputSchema>;
  context: Context;
}) => {
  if (!env.NEXT_PUBLIC_PARTYKIT_HOST)
    throw new ORPCError("NOT_FOUND", {
      message: "PartyKit not configured",
    });

  const typebot = await prisma.typebot.findUnique({
    where: { id: typebotId },
    select: {
      version: true,
      groups: true,
      workspace: {
        select: {
          isSuspended: true,
          isPastDue: true,
          members: {
            where: { userId: user.id },
            select: {
              userId: true,
              role: true,
            },
          },
        },
      },
      collaborators: {
        where: { userId: user.id },
        select: {
          userId: true,
        },
      },
    },
  });

  if (!typebot || (await isReadTypebotForbidden(typebot, user)))
    throw new ORPCError("NOT_FOUND", {
      message: "Typebot not found",
    });

  if (!isTypebotVersionAtLeastV6(typebot.version))
    throw new ORPCError("BAD_REQUEST", {
      message: "Typebot version not supported",
    });

  const block = parseGroups(typebot.groups, {
    typebotVersion: typebot.version,
  })
    .flatMap((g) => g.blocks)
    .find(byId(blockId));

  if (!block || block.type !== LogicBlockType.WEBHOOK)
    throw new ORPCError("NOT_FOUND", {
      message: "Webhook block not found",
    });

  const chatSession = await getSession(getWhatsAppPreviewSessionId(phone));

  if (
    !chatSession?.state?.whatsApp ||
    chatSession.state.previewUserId !== user.id ||
    chatSession.state.typebotsQueue[0]?.typebot.id !== typebotId ||
    chatSession.state.currentBlockId !== blockId
  )
    throw new ORPCError("BAD_REQUEST", {
      message:
        "No WhatsApp preview you started is waiting at this webhook block on this phone number. Start it from your own account, then try again.",
    });

  await resumeWhatsAppFlow({
    receivedMessages: [
      {
        from: phone,
        timestamp: new Date().toISOString(),
        type: "webhook",
        webhook: {
          data: await signWhatsAppWebhookResponse(chatSession.state, body),
        },
      },
    ],
    sessionId: chatSession.id,
    expectedSessionCreatedAt: chatSession.createdAt,
    callFrom: "webhook",
  });

  return { message: "OK" };
};
