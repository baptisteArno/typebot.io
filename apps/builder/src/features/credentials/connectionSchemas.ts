import { z } from "zod";
export const gmailConnectionSchema = z.object({
  version: z.string(),
  email: z.string().optional(),
  client: z.object({ id: z.string() }).optional(),
});

export const whatsAppConnectionSchema = z.object({
  version: z.string(),
  provider: z.enum(["meta", "360dialog"]),
  hasSecret: z.boolean(),
  wabaId: z.string().optional(),
});
