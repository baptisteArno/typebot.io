import { sendRequest } from "@typebot.io/lib/utils";
import type { Prisma } from "@typebot.io/prisma/types";
import type { StartedResult } from "@/helpers/sessionStorage";

export const updateResultQuery = async (
  { id, writeKey }: StartedResult,
  result: Partial<Prisma.Result>,
) =>
  sendRequest<Prisma.Result>({
    url: `/api/typebots/t/results/${id}`,
    method: "PATCH",
    body: { ...result, writeKey },
  });
