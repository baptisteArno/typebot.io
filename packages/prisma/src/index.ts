import type { PrismaClient } from "@prisma/client";
import { createPrismaClient } from "./createPrismaClient";

declare const global: { prisma: PrismaClient };

if (!global.prisma)
  global.prisma = createPrismaClient(process.env.DATABASE_URL);

export default global.prisma;
