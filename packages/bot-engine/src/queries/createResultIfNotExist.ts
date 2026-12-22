import type { TypebotInSession } from "@typebot.io/chat-session/schemas";
import { filterNonSessionVariablesWithValues } from "@typebot.io/variables/filterVariablesWithValues";
import { withResultWrite } from "./withResultWrite";

type Props = {
  resultId: string;
  typebot: TypebotInSession;
  hasStarted: boolean;
  isCompleted: boolean;
};

export const createResultIfNotExist = async ({
  resultId,
  typebot,
  hasStarted,
  isCompleted,
}: Props) =>
  withResultWrite({ typebotId: typebot.id }, async (tx) => {
    const existingResult = await tx.result.findUnique({
      where: { id: resultId },
      select: { id: true },
    });
    if (existingResult) return;
    return tx.result.createMany({
      data: [
        {
          id: resultId,
          typebotId: typebot.id,
          isCompleted: !!isCompleted,
          hasStarted,
          variables: filterNonSessionVariablesWithValues(typebot.variables),
        },
      ],
    });
  });
