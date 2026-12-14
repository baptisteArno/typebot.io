import { z } from "zod";
import { whatsAppMediaFileNamePattern } from "../constants";

export const whatsAppMediaFileNameSchema = z
  .string()
  .regex(whatsAppMediaFileNamePattern, "Invalid WhatsApp media file name");
