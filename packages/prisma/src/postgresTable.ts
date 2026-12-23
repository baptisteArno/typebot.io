import { Prisma } from "@prisma/client";

// Prisma applies the connection URL's schema to generated queries only.
export const postgresTable = (
  table:
    | "Workspace"
    | "Typebot"
    | "Result"
    | "ChatSession"
    | "PendingFileDeletion",
) => {
  const schema =
    new URL(
      process.env.DATABASE_URL ?? "postgres://localhost",
    ).searchParams.get("schema") ?? "public";
  return Prisma.raw(`"${schema.replaceAll('"', '""')}"."${table}"`);
};
