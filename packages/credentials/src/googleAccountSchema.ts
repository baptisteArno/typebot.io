import { z } from "@typebot.io/zod";

export const googleAccountSchema = z.object({
  sub: z.string().min(1),
  email: z.string().email(),
});
