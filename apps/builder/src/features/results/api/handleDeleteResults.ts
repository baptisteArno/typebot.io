import { ORPCError } from "@orpc/server";
import type { User } from "@typebot.io/user/schemas";
import { z } from "zod";
import { deleteTypebotData } from "@/features/results/api/deleteTypebotData";

// Nothing may default to deleting every result: a client can misspell a
// parameter, send an empty list, or drop the body of a DELETE request.
export const deleteResultsInputSchema = z.strictObject({
  typebotId: z
    .string()
    .describe(
      "[Where to find my bot's ID?](../how-to#how-to-find-my-typebotid)",
    ),
  resultIds: z
    .string()
    .transform((ids) =>
      ids
        .split(",")
        .map((id) => id.trim())
        .filter(Boolean),
    )
    .refine((ids) => ids.length > 0, "resultIds contains no result ID")
    .optional()
    .describe(
      "Comma separated list of the result IDs to delete. Required unless `deleteAll` is `true`.",
    ),
  deleteAll: z
    .literal(["true", true])
    .optional()
    .describe(
      "Set to `true` to delete all the results of the bot. ⚠️ Can't be combined with `resultIds`.",
    ),
});

export const handleDeleteResults = async ({
  input,
  context: { user },
}: {
  input: z.infer<typeof deleteResultsInputSchema>;
  context: { user: Pick<User, "id"> };
}) => {
  if ((input.resultIds === undefined) === (input.deleteAll === undefined))
    throw new ORPCError("BAD_REQUEST", {
      message:
        "Provide either resultIds to delete specific results or deleteAll=true to delete all the results of the bot.",
    });
  await deleteTypebotData(input.typebotId, user, {
    deleteBot: false,
    resultIds: input.resultIds ?? "all",
  });
};
