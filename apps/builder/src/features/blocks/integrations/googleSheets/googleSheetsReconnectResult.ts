import { z } from "zod";

export const googleSheetsReconnectResultSchema = z.enum([
  "connected",
  "connection-changed",
  "original-account-required",
  "failed",
  "cancelled",
]);

export type GoogleSheetsReconnectResult = z.infer<
  typeof googleSheetsReconnectResultSchema
>;
