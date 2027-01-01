import type { Block } from "@typebot.io/blocks-core/schemas/schema";
import { InputBlockType } from "@typebot.io/blocks-inputs/constants";
import type { PaymentInputBlock } from "@typebot.io/blocks-inputs/payment/schema";
import prisma from "@typebot.io/prisma";
import type { PublicTypebot } from "@typebot.io/typebot/schemas/publicTypebot";
import { isPublishedWithoutVersion } from "./findPublishedBotWithoutVersion";

/**
 * The first engine sends the options of its payment block without naming its
 * bot, so look for that block in the bots of the workspace that gets paid.
 */
export const findPublishedPaymentOptions = async (
  requestedOptions: NonNullable<PaymentInputBlock["options"]>,
  workspaceId: string,
) => {
  const publishedBots = (await prisma.publicTypebot.findMany({
    where: {
      ...isPublishedWithoutVersion,
      typebot: { ...isPublishedWithoutVersion.typebot, workspaceId },
    },
    select: { groups: true },
  })) as unknown as Pick<PublicTypebot, "groups">[];
  return publishedBots
    .flatMap<Block>(({ groups }) =>
      groups.flatMap<Block>(({ blocks }) => blocks),
    )
    .filter((block) => block.type === InputBlockType.PAYMENT)
    .find(
      ({ options }) =>
        options?.credentialsId === requestedOptions.credentialsId &&
        options?.amount === requestedOptions.amount &&
        options?.currency === requestedOptions.currency &&
        options?.additionalInformation?.email ===
          requestedOptions.additionalInformation?.email,
    )?.options;
};
