import { type Prisma, PrismaClient } from "@prisma/client";
import { createPrismaAdapter } from "./createPrismaAdapter";

export const createPrismaClient = (url: string | undefined) =>
  new PrismaClient<Prisma.PrismaClientOptions>({
    // The internal version is explicitly selected only after the migration.
    // Implicit reads and writes must also work against the previous schema.
    omit: { typebot: { resultsExportVersion: true } },
    adapter: createPrismaAdapter(url),
  });
