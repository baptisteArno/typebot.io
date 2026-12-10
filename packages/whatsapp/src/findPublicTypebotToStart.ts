import type { Message } from "@typebot.io/chat-api/schemas";
import {
  ComparisonOperators,
  LogicalOperator,
} from "@typebot.io/conditions/constants";
import { isNotDefined } from "@typebot.io/lib/utils";
import prisma from "@typebot.io/prisma";
import type { Settings } from "@typebot.io/settings/schemas";
import type { PublicTypebot } from "@typebot.io/typebot/schemas/publicTypebot";
import type { Typebot } from "@typebot.io/typebot/schemas/typebot";
import { WhatsAppError } from "./WhatsAppError";

type Props = {
  workspaceId: string | undefined;
  credentialsId: string | undefined;
  incomingMessage: Message | undefined;
};

export const findPublicTypebotToStart = async ({
  workspaceId,
  credentialsId,
  incomingMessage,
}: Props) => {
  if (!workspaceId || !credentialsId)
    throw new WhatsAppError(
      "Can't start WhatsApp session without workspaceId or credentialsId",
    );

  const publicTypebotsWithWhatsAppEnabled =
    (await prisma.publicTypebot.findMany({
      where: {
        typebot: { workspaceId, whatsAppCredentialsId: credentialsId },
      },
      select: {
        settings: true,
        typebot: {
          select: {
            id: true,
            publicId: true,
            isArchived: true,
            isClosed: true,
            workspace: { select: { isQuarantined: true, isSuspended: true } },
          },
        },
      },
    })) as (Pick<PublicTypebot, "settings"> & {
      typebot: Pick<Typebot, "id" | "publicId" | "isArchived" | "isClosed"> & {
        workspace: { isQuarantined: boolean; isSuspended: boolean };
      };
    })[];

  const botsWithWhatsAppEnabled = publicTypebotsWithWhatsAppEnabled.filter(
    (publicTypebot) =>
      publicTypebot.typebot.publicId &&
      publicTypebot.settings.whatsApp?.isEnabled,
  );

  const publicTypebotWithMatchedCondition = botsWithWhatsAppEnabled.find(
    (publicTypebot) =>
      (publicTypebot.settings.whatsApp?.startCondition?.comparisons.length ??
        0) > 0 &&
      messageMatchStartCondition(
        incomingMessage ?? { type: "text", text: "" },
        publicTypebot.settings.whatsApp?.startCondition,
      ),
  );

  const publicTypebot =
    publicTypebotWithMatchedCondition ??
    botsWithWhatsAppEnabled.find(
      (publicTypebot) => !publicTypebot.settings.whatsApp?.startCondition,
    );

  if (isNotDefined(publicTypebot)) {
    if (botsWithWhatsAppEnabled.length > 0)
      throw new WhatsAppError("Message did not matched any condition");
    throw new WhatsAppError(
      "No public typebot with WhatsApp integration found",
    );
  }

  // Same refusals as startSession, checked after routing so a closed bot
  // still owns the messages that match its start condition.
  const { isArchived, isClosed, workspace } = publicTypebot.typebot;
  if (
    isArchived ||
    isClosed ||
    workspace.isQuarantined ||
    workspace.isSuspended
  )
    throw new WhatsAppError("Typebot to start is unavailable", {
      typebotId: publicTypebot.typebot.id,
    });

  return {
    settings: publicTypebot.settings,
    typebot: {
      id: publicTypebot.typebot.id,
      publicId: publicTypebot.typebot.publicId,
    },
  };
};

const messageMatchStartCondition = (
  message: Message | undefined,
  startCondition: NonNullable<Settings["whatsApp"]>["startCondition"],
) => {
  if (!startCondition) return true;
  if (message?.type !== "text" || !message.text) return false;
  return (startCondition.logicalOperator ?? LogicalOperator.AND) ===
    LogicalOperator.AND
    ? startCondition.comparisons.every((comparison) =>
        matchComparison(
          message.text,
          comparison.comparisonOperator,
          comparison.value,
        ),
      )
    : startCondition.comparisons.some((comparison) =>
        matchComparison(
          message.text,
          comparison.comparisonOperator,
          comparison.value,
        ),
      );
};

const matchComparison = (
  inputValue: string,
  comparisonOperator?: ComparisonOperators,
  value?: string,
): boolean | undefined => {
  if (!comparisonOperator) return false;
  switch (comparisonOperator) {
    case ComparisonOperators.CONTAINS: {
      if (!value) return false;
      return inputValue
        .trim()
        .toLowerCase()
        .includes(value.trim().toLowerCase());
    }
    case ComparisonOperators.EQUAL: {
      return inputValue === value;
    }
    case ComparisonOperators.NOT_EQUAL: {
      return inputValue !== value;
    }
    case ComparisonOperators.GREATER: {
      if (!value) return false;
      return Number.parseFloat(inputValue) > Number.parseFloat(value);
    }
    case ComparisonOperators.LESS: {
      if (!value) return false;
      return Number.parseFloat(inputValue) < Number.parseFloat(value);
    }
    case ComparisonOperators.IS_SET: {
      return inputValue.length > 0;
    }
    case ComparisonOperators.IS_EMPTY: {
      return inputValue.length === 0;
    }
    case ComparisonOperators.STARTS_WITH: {
      if (!value) return false;
      return inputValue.toLowerCase().startsWith(value.toLowerCase());
    }
    case ComparisonOperators.ENDS_WITH: {
      if (!value) return false;
      return inputValue.toLowerCase().endsWith(value.toLowerCase());
    }
    case ComparisonOperators.NOT_CONTAINS: {
      if (!value) return false;
      return !inputValue
        .trim()
        .toLowerCase()
        .includes(value.trim().toLowerCase());
    }
  }
};
