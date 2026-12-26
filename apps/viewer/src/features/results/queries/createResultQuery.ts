import { sendRequest } from "@typebot.io/lib/utils";
import type { Prisma } from "@typebot.io/prisma/types";

export const createResultQuery = async (typebotId: string) => {
  return sendRequest<
    | { result: Prisma.Result; writeKey?: string; hasReachedLimit?: false }
    | { result: null; hasReachedLimit: true }
  >({
    url: `/api/typebots/${typebotId}/results`,
    method: "POST",
  });
};
