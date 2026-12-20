import { z } from "@typebot.io/zod";

/**
 * Older refreshes saved the platform secret under "client". Keep only apps
 * with a different ID and reject inconsistent records before using any token.
 */
export const parseOAuthClient = (
  data: object,
  defaultId: string | undefined,
) => {
  const result = storedClients.safeParse(data);
  if (!result.success) return;
  const { client, customClient } = result.data;
  if (
    client &&
    customClient &&
    (client.id !== customClient.id || client.secret !== customClient.secret)
  )
    return;
  const saved = customClient ?? client;
  return { customClient: saved?.id === defaultId ? undefined : saved };
};

const clientSchema = z.object({
  id: z.string().min(1),
  secret: z.string().min(1),
});
const storedClients = z.object({
  client: clientSchema.optional(),
  customClient: clientSchema.optional(),
});
