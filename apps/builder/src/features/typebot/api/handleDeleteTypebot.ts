import type { User } from "@typebot.io/user/schemas";
import { z } from "zod";
import { deleteTypebotData } from "@/features/results/api/deleteTypebotData";

export const deleteTypebotInputSchema = z.object({
  typebotId: z
    .string()
    .describe(
      "[Where to find my bot's ID?](../how-to#how-to-find-my-typebotid)",
    ),
});

export const handleDeleteTypebot = async ({
  input: { typebotId },
  context: { user },
}: {
  input: z.infer<typeof deleteTypebotInputSchema>;
  context: { user: Pick<User, "id"> };
}) => {
  await deleteTypebotData(typebotId, user, { deleteBot: true });
  return { message: "success" as const };
};
