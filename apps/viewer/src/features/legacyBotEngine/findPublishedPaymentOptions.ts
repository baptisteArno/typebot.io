import { InputBlockType } from "@typebot.io/blocks-inputs/constants";
import type { PaymentInputBlock } from "@typebot.io/blocks-inputs/payment/schema";
import type { Group } from "@typebot.io/groups/schemas";
import prisma from "@typebot.io/prisma";
import { isPublishedWithoutVersion } from "./findPublishedBotWithoutVersion";

type PaymentOptions = NonNullable<PaymentInputBlock["options"]>;

// The first bot engine sends the options of its payment block without the ID of
// the bot. They must be the ones of a bot it still runs, in the workspace that
// owns the Stripe account.
export const findPublishedPaymentOptions = async (
  sentOptions: PaymentOptions,
  workspaceId: string,
): Promise<PaymentOptions | undefined> => {
  const publishedBots = await prisma.publicTypebot.findMany({
    where: {
      ...isPublishedWithoutVersion,
      typebot: { ...isPublishedWithoutVersion.typebot, workspaceId },
    },
    select: { groups: true },
  });
  for (const { groups } of publishedBots as unknown as { groups: Group[] }[])
    for (const { blocks } of groups)
      for (const block of blocks)
        if (
          block.type === InputBlockType.PAYMENT &&
          block.options?.credentialsId === sentOptions.credentialsId &&
          block.options?.amount === sentOptions.amount &&
          block.options?.currency === sentOptions.currency &&
          block.options?.additionalInformation?.email ===
            sentOptions.additionalInformation?.email
        )
          return block.options;
};
