import { ORPCError } from "@orpc/server";
import { getFileTempUrl } from "@typebot.io/lib/s3/getFileTempUrl";
import type { User } from "@typebot.io/user/schemas";
import { z } from "zod";
import { getResultFilePrefix } from "./getResultFilePrefix";

export const getResultBlockFileInputSchema = z.object({
  typebotId: z.string(),
  resultId: z.string(),
  blockId: z.string(),
  fileName: z.string(),
});

export const handleGetResultBlockFile = async ({
  input: { typebotId, resultId, blockId, fileName },
  context: { user },
}: {
  input: z.infer<typeof getResultBlockFileInputSchema>;
  context: { user: Pick<User, "id" | "email"> };
}) => {
  const prefix = await getResultFilePrefix(
    user,
    typebotId,
    resultId,
    fileName,
    blockId,
  );
  const tmpUrl = await getFileTempUrl({
    key: `${prefix}blocks/${blockId}/${fileName}`,
  });

  if (!tmpUrl) throw new ORPCError("NOT_FOUND", { message: "File not found" });

  return {
    headers: {
      location: tmpUrl,
    },
  };
};
