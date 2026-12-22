import { Prisma } from "@prisma/client";

// The cloud apps deploy before the separately approved schema change.
// Only a confirmed old schema may use public-only cleanup. Never infer
// that state from an unavailable database or a half-applied migration.
export const hasFileDeletionSchema = async () => {
  const { default: prisma } = await import("./index");
  const url = new URL(process.env.DATABASE_URL ?? "postgres://localhost");
  const schema =
    url.protocol === "mysql:"
      ? Prisma.sql`DATABASE()`
      : Prisma.sql`${url.searchParams.get("schema") ?? "public"}`;
  // PlanetScale types information_schema.table_name as binary, which Prisma
  // returns as bytes, so select a literal instead.
  const columns = await prisma.$queryRaw<
    { table_name: string; column_name: string }[]
  >`
    SELECT CASE WHEN table_name = 'Typebot' THEN 'Typebot' ELSE 'PendingFileDeletion' END AS table_name,
      column_name AS column_name
    FROM information_schema.columns WHERE table_schema = ${schema}
    AND ((table_name = 'Typebot' AND column_name IN ('id','resultsExportVersion'))
      OR (table_name = 'PendingFileDeletion' AND column_name = 'id'))`;
  const has = (table: string, field: string) =>
    columns.some((c) => c.table_name === table && c.column_name === field);
  const version = has("Typebot", "resultsExportVersion");
  const queue = has("PendingFileDeletion", "id");
  if (!has("Typebot", "id") || version !== queue)
    throw new Error("Cannot determine file deletion schema");
  return version && queue;
};
