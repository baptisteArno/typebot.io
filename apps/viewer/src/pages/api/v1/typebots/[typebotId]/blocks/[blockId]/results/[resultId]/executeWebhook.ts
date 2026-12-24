import { LogicBlockType } from "@typebot.io/blocks-logic/constants";
import { getSession } from "@typebot.io/chat-session/queries/getSession";
import { env } from "@typebot.io/env";
import { parseGroups } from "@typebot.io/groups/helpers/parseGroups";
import {
  badRequest,
  forbidden,
  internalServerError,
  methodNotAllowed,
  notFound,
} from "@typebot.io/lib/api/utils";
import { byId } from "@typebot.io/lib/utils";
import prisma from "@typebot.io/prisma";
import { WorkspaceRole } from "@typebot.io/prisma/enum";
import type { Prisma } from "@typebot.io/prisma/types";
import { isTypebotVersionAtLeastV6 } from "@typebot.io/schemas/helpers/isTypebotVersionAtLeastV6";
import { getTypebotAccessRight } from "@typebot.io/typebot/helpers/getTypebotAccessRight";
import { resumeWhatsAppFlow } from "@typebot.io/whatsapp/resumeWhatsAppFlow";
import type { NextApiRequest, NextApiResponse } from "next";
import PartySocket from "partysocket";
import { authenticateUser } from "@/helpers/authenticateUser";

const accessSelect = {
  workspace: {
    select: {
      id: true,
      isSuspended: true,
      isPastDue: true,
      members: {
        where: { role: { not: WorkspaceRole.GUEST } },
        select: { userId: true },
      },
    },
  },
  collaborators: { select: { userId: true, type: true } },
} satisfies Prisma.Prisma.TypebotSelect;

// Resuming a flow requires write access, independently of public sharing.
const canResumeFlow = (
  user: Pick<Prisma.User, "id" | "email">,
  typebot: Prisma.Prisma.TypebotGetPayload<{ select: typeof accessSelect }>,
) =>
  !typebot.workspace.isSuspended &&
  !typebot.workspace.isPastDue &&
  getTypebotAccessRight(user, typebot) === "write";

const handler = async (req: NextApiRequest, res: NextApiResponse) => {
  if (req.method === "POST") {
    if (!env.NEXT_PUBLIC_PARTYKIT_HOST) return notFound(res);
    const user = await authenticateUser(req);
    if (!user) return forbidden(res, "User not authenticated");
    const typebotId = req.query.typebotId as string;
    const blockId = req.query.blockId as string;
    const resultId = req.query.resultId as string;
    const typebot = await prisma.typebot.findUnique({
      where: { id: typebotId },
      select: {
        version: true,
        groups: true,
        whatsAppCredentialsId: true,
        ...accessSelect,
      },
    });
    if (!typebot || !canResumeFlow(user, typebot))
      return notFound(res, "Typebot not found");
    if (!isTypebotVersionAtLeastV6(typebot.version))
      return internalServerError(res);
    const block = parseGroups(typebot.groups, {
      typebotVersion: typebot.version,
    })
      .flatMap((g) => g.blocks)
      .find(byId(blockId));
    if (!block || block.type !== LogicBlockType.WEBHOOK)
      return notFound(res, "Webhook block not found");

    const result = await prisma.result.findUnique({
      where: {
        id: resultId,
      },
      select: {
        lastChatSessionId: true,
        typebot: { select: accessSelect },
      },
    });

    // The result belongs to the parent bot when a linked bot is waiting.
    if (!result?.lastChatSessionId || !canResumeFlow(user, result.typebot))
      return notFound(res, "No chat session found");

    const chatSession = await getSession(result.lastChatSessionId);

    if (chatSession?.state?.whatsApp) {
      // The next conversation of the same contact reuses the session ID.
      const isResultInSession = chatSession.state.typebotsQueue.some(
        (queued) => queued.resultId === resultId,
      );
      if (
        !isResultInSession ||
        chatSession.state.typebotsQueue[0]?.typebot.id !== typebotId ||
        chatSession.state.currentBlockId !== blockId
      )
        return badRequest(res, "No matching webhook wait");
      if (!typebot.whatsAppCredentialsId)
        return internalServerError(
          res,
          "Found WA session but no credentialsId in typebot",
        );
      const from = chatSession.id.split("-").at(-1);
      if (!from)
        return internalServerError(
          res,
          "Expected session ID to end with -{receivedMessage.from}",
        );
      await resumeWhatsAppFlow({
        receivedMessages: [
          {
            from,
            timestamp: new Date().toISOString(),
            type: "webhook",
            webhook: {
              data: parseBodyForWhatsApp(req),
            },
          },
        ],
        workspaceId: typebot.workspace.id,
        sessionId: chatSession.id,
        credentialsId: typebot.whatsAppCredentialsId,
        callFrom: "webhook",
      });
      return res.status(200).send("OK");
    }

    try {
      await PartySocket.fetch(
        { host: env.NEXT_PUBLIC_PARTYKIT_HOST, room: `${resultId}/webhooks` },
        {
          method: "POST",
          body: parseBody(req),
        },
      );
    } catch (error) {
      console.error("PartySocket.fetch error:", error);
      return internalServerError(res, "PartySocket.fetch error");
    }

    return res.status(200).send("OK");
  }
  return methodNotAllowed(res);
};

function parseBodyForWhatsApp(req: NextApiRequest): string | undefined {
  if (!req.body) return;
  return typeof req.body === "string"
    ? JSON.stringify({ data: JSON.parse(req.body) })
    : JSON.stringify({ data: req.body }, null, 2);
}

function parseBody(req: NextApiRequest): string | undefined {
  if (!req.body) return;
  return typeof req.body === "string"
    ? req.body
    : JSON.stringify(req.body, null, 2);
}

export default handler;
