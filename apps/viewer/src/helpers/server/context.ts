import type { inferAsyncReturnType } from "@trpc/server";
import type * as trpcNext from "@trpc/server/adapters/next";
import { env } from "@typebot.io/env";
import type { Prisma } from "@typebot.io/prisma/types";
import { mockedUser } from "@typebot.io/user/mockedUser";
import type { NextApiRequest } from "next";
import { authenticateUser } from "../authenticateUser";

export async function createContext(opts: trpcNext.CreateNextContextOptions) {
  const user = await getAuthenticatedUser(opts.req);

  return {
    user,
    origin: opts.req.headers.origin,
    iframeReferrerOrigin: opts.req.headers[
      "x-typebot-iframe-referrer-origin"
    ] as string | undefined,
  };
}

const getAuthenticatedUser = async (
  req: NextApiRequest,
): Promise<Prisma.User | undefined> => {
  if (env.NEXT_PUBLIC_E2E_TEST) return mockedUser;
  if (typeof window !== "undefined") return;
  return authenticateUser(req);
};

export type Context = inferAsyncReturnType<typeof createContext>;
