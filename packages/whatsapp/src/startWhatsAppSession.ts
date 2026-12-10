import { startSession } from "@typebot.io/bot-engine/startSession";
import type {
  ContinueChatResponse,
  Message,
} from "@typebot.io/chat-api/schemas";
import type { SessionState } from "@typebot.io/chat-session/schemas";
import type { Prisma } from "@typebot.io/prisma/types";
import type { SessionStore } from "@typebot.io/runtime-session-store";
import { defaultSessionExpiryTimeout } from "@typebot.io/settings/constants";
import type { SetVariableHistoryItem } from "@typebot.io/variables/schemas";
import type { findWhatsAppTypebotToStart } from "./findWhatsAppTypebotToStart";
import type { WhatsAppMessageReferral } from "./schemas";

type Props = {
  incomingMessage?: Message;
  convertIncomingMessage?: (typebotId: string) => Promise<Message | undefined>;
  publicTypebot: Awaited<ReturnType<typeof findWhatsAppTypebotToStart>>;
  contact: NonNullable<SessionState["whatsApp"]>["contact"];
  referral?: WhatsAppMessageReferral;
  sessionStore: SessionStore;
};

export const startWhatsAppSession = async ({
  incomingMessage,
  convertIncomingMessage,
  publicTypebot,
  contact,
  referral,
  sessionStore,
}: Props): Promise<
  ContinueChatResponse & {
    newSessionState: SessionState;
    visitedEdges: Prisma.VisitedEdge[];
    setVariableHistory: SetVariableHistoryItem[];
  }
> => {
  const sessionExpiryTimeoutHours =
    publicTypebot.settings.whatsApp?.sessionExpiryTimeout ??
    defaultSessionExpiryTimeout;

  return startSession({
    version: 2,
    startParams: {
      type: "live",
      publicId: publicTypebot.typebot.publicId as string,
      isOnlyRegistering: false,
      isStreamEnabled: false,
      textBubbleContentFormat: "richText",
      message: convertIncomingMessage
        ? await convertIncomingMessage(publicTypebot.typebot.id)
        : incomingMessage,
    },
    initialSessionState: {
      whatsApp: {
        contact,
        referral: referral
          ? {
              sourceId: referral.source_id,
              ctwaClickId: referral.ctwa_clid,
            }
          : undefined,
      },
      expiryTimeout: sessionExpiryTimeoutHours * 60 * 60 * 1000,
    },
    sessionStore,
  });
};
