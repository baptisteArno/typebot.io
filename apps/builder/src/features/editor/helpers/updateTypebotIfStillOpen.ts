import type { TypebotV6 } from "@typebot.io/typebot/schemas/typebot";

// A save can settle after the user opened another bot in the same editor.
export const updateTypebotIfStillOpen =
  (typebotId: string, update: (openTypebot: TypebotV6) => TypebotV6) =>
  (openTypebot: TypebotV6): TypebotV6 =>
    openTypebot?.id === typebotId ? update(openTypebot) : openTypebot;
