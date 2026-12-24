import { InputBlockType } from "@typebot.io/blocks-inputs/constants";
import type { PaymentInputBlock } from "@typebot.io/blocks-inputs/payment/schema";
import type { InputBlock } from "@typebot.io/blocks-inputs/schema";
import type { ContinueChatResponse } from "@typebot.io/chat-api/schemas";
import type { SessionState } from "@typebot.io/chat-session/schemas";
import type { SessionStore } from "@typebot.io/runtime-session-store";
import { deepParseVariables } from "@typebot.io/variables/deepParseVariables";
import type { Variable } from "@typebot.io/variables/schemas";
import { injectVariableValuesInCardsBlock } from "./blocks/cards/injectVariableValuesInCardsBlock";
import { injectVariableValuesInButtonsInputBlock } from "./blocks/inputs/buttons/injectVariableValuesInButtonsInputBlock";
import { parseDateInput } from "./blocks/inputs/date/parseDateInput";
import { formatPaymentInput } from "./blocks/inputs/payment/formatPaymentInput";
import { injectVariableValuesInPictureChoiceBlock } from "./blocks/inputs/pictureChoice/injectVariableValuesInPictureChoiceBlock";
import { getPrefilledInputValue } from "./getPrefilledValue";

export const formatInputForChatResponse = async (
  block: InputBlock,
  { state, sessionStore }: { state: SessionState; sessionStore: SessionStore },
): Promise<{
  input: ContinueChatResponse["input"];
  newSessionState: SessionState;
}> => {
  if (block.type === InputBlockType.PAYMENT)
    return formatPaymentInput(block, { state, sessionStore });
  return {
    input: injectVariableValuesInInputBlock(block, {
      variables: state.typebotsQueue[0].typebot.variables,
      sessionStore,
    }),
    newSessionState: state,
  };
};

const injectVariableValuesInInputBlock = (
  block: Exclude<InputBlock, PaymentInputBlock>,
  {
    variables,
    sessionStore,
  }: { variables: Variable[]; sessionStore: SessionStore },
): ContinueChatResponse["input"] => {
  switch (block.type) {
    case InputBlockType.CHOICE: {
      return injectVariableValuesInButtonsInputBlock(block, {
        variables,
        sessionStore,
      });
    }
    case InputBlockType.PICTURE_CHOICE: {
      return injectVariableValuesInPictureChoiceBlock(block, {
        variables,
        sessionStore,
      });
    }
    case InputBlockType.NUMBER: {
      return deepParseVariables(
        {
          ...block,
          prefilledValue: getPrefilledInputValue(variables)(block),
        },
        {
          variables,
          sessionStore,
        },
      );
    }
    case InputBlockType.DATE: {
      return parseDateInput(block, {
        variables,
        sessionStore,
      });
    }
    case InputBlockType.RATING: {
      return deepParseVariables(
        {
          ...block,
          prefilledValue: getPrefilledInputValue(variables)(block),
        },
        {
          variables,
          sessionStore,
        },
      );
    }
    case InputBlockType.CARDS: {
      return injectVariableValuesInCardsBlock(block, {
        variables,
        sessionStore,
      });
    }
    default: {
      return deepParseVariables(
        {
          ...block,
          prefilledValue: getPrefilledInputValue(variables)(block),
        },
        {
          variables,
          sessionStore,
        },
      );
    }
  }
};
