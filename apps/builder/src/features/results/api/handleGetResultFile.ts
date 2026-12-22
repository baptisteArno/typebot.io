import { ORPCError } from "@orpc/server";
import { getFileTempUrl } from "@typebot.io/lib/s3/getFileTempUrl";
import type { User } from "@typebot.io/user/schemas";
import { z } from "zod";
import { getResultFilePrefix } from "./getResultFilePrefix";

export const getResultFileInputSchema = z.object({
  typebotId: z.string(),
  resultId: z.string(),
  fileName: z.string(),
});

export const handleGetResultFile = async ({
  input: { typebotId, resultId, fileName },
  context: { user },
}: {
  input: z.infer<typeof getResultFileInputSchema>;
  context: { user: Pick<User, "id" | "email"> };
}) => {
  const prefix = await getResultFilePrefix(user, typebotId, resultId, fileName);
  const tmpUrl = await getFileTempUrl({
    key: `${prefix}${fileName}`,
  });

  if (!tmpUrl) throw new ORPCError("NOT_FOUND", { message: "File not found" });

  return {
    headers: {
      location: tmpUrl,
    },
  };
};
