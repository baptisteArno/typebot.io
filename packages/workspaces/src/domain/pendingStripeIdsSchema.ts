import { z } from "zod";

export const pendingStripeIdsSchema = z.array(z.string().min(1));
