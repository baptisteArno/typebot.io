import type { User } from "@typebot.io/user/schemas";
import { z } from "zod";
import { deleteTypebotData } from "@/features/results/api/deleteTypebotData";

export const deleteResultsInputSchema = z.object({
  typebotId: z
    .string()
    .describe(
      "[Where to find my bot's ID?](../how-to#how-to-find-my-typebotid)",
    ),
  resultIds: z
    .string()
    .describe(
      "Comma separated list of ids. If not provided, all results will be deleted. ⚠️",
    )
    .optional(),
});

export const handleDeleteResults = async ({
  input,
  context: { user },
}: {
  input: z.infer<typeof deleteResultsInputSchema>;
  context: { user: Pick<User, "id"> };
}) => {
  await deleteTypebotData(input.typebotId, user, {
    deleteBot: false,
    resultIds: input.resultIds?.split(","),
  });
};
