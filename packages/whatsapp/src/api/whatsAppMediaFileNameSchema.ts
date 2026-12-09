import { z } from "zod";

// Media URLs built in convertWhatsAppMessageToTypebotMessage are `<numeric media ID>[.<extension>]`.
export const whatsAppMediaFileNameSchema = z
  .string()
  .regex(/^\d+(\.[A-Za-z0-9]+)?$/, "Invalid WhatsApp media ID");
