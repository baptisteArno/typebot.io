import { type PendingFileDeletion, Prisma } from "@prisma/client";
import prisma from "@typebot.io/prisma";
import { postgresTable } from "@typebot.io/prisma/postgresTable";

type Attempt = Pick<PendingFileDeletion, "id" | "recheck" | "nextAttemptAt">;

export const recordFileDeletionAttempt = async (
  jobs: Attempt[],
  outcome: "success" | "failure",
) => {
  const { recheck } = jobs[0];
  const mysql = process.env.DATABASE_URL?.startsWith("mysql://");
  const table = mysql
    ? Prisma.sql`PendingFileDeletion`
    : postgresTable("PendingFileDeletion");
  const deadline = mysql
    ? Prisma.sql`nextAttemptAt`
    : Prisma.sql`"nextAttemptAt"`;

  // With MySQL relation emulation, updateMany checks recheck in a SELECT
  // then updates by ID alone. Keep each deadline paired with its ID in the
  // write so a stale attempt cannot shorten or consume another attempt's wait.
  const attempts = jobs.map(
    ({ id, nextAttemptAt }) => Prisma.sql`(${id}, ${nextAttemptAt})`,
  );
  const where = Prisma.sql`
    WHERE recheck = ${recheck} AND (id, ${deadline}) IN (${Prisma.join(attempts)})`;
  if (outcome === "success" && recheck)
    return prisma.$executeRaw`DELETE FROM ${table} ${where}`;

  // Re-list an hour after the first success to catch late uploads.
  const succeeded = outcome === "success";
  const next = new Date(Date.now() + (succeeded ? 60 : 5) * 60_000);
  return prisma.$executeRaw`
    UPDATE ${table} SET recheck = ${succeeded || recheck}, ${deadline} = ${next}
    ${where}`;
};
