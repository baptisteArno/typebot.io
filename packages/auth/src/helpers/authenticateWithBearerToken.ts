import { getApiTokenLookup } from "@typebot.io/lib/apiToken";
import { findApiTokenOwner } from "@typebot.io/prisma/findApiTokenOwner";
import { type ClientUser, clientUserSchema } from "@typebot.io/user/schemas";

export const authenticateWithBearerToken = async (
  req: Request,
): Promise<ClientUser | null> => {
  const owner = await findApiTokenOwner(
    getApiTokenLookup(req.headers.get("authorization")),
    { migrate: true },
  );
  return owner ? clientUserSchema.parse(owner) : null;
};
