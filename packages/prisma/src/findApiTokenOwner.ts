import prisma from "./index";

const getValidAfter = () => {
  const value = process.env.TYPEBOT_API_TOKEN_VALID_AFTER;
  if (value === undefined) return;
  const cutoff = new Date(value);
  if (!Number.isFinite(cutoff.getTime()) || cutoff.toISOString() !== value)
    throw new Error("Invalid API token cutoff. Expected an ISO UTC timestamp.");
  return cutoff;
};

export const findApiTokenOwner = async (
  lookup: { token: string; digest: string } | undefined,
  { migrate = false }: { migrate?: boolean } = {},
) => {
  if (!lookup) return;
  const { token, digest } = lookup;
  const cutoff = getValidAfter();
  const select = {
    id: true,
    token: true,
    createdAt: true,
    owner: true,
  } as const;
  // Match exactly even on databases with a case-insensitive collation.
  const rows = await prisma.apiToken.findMany({
    where: { token: { in: [digest, token] } },
    select,
  });
  const current = rows.find((row) => row.token === digest);
  const previous = rows.find((row) => row.token === token);
  const match = current ?? previous;
  if (!match || (cutoff && match.createdAt <= cutoff)) return;
  if (current || !migrate) return match.owner;

  // A concurrent migration or removal must not restore a stale record.
  const result = await prisma.apiToken.updateMany({
    where: { id: match.id, token },
    data: { token: digest },
  });
  if (result.count === 1) return match.owner;
  const migrated = await prisma.apiToken.findUnique({
    where: { id: match.id },
    select,
  });
  if (migrated?.token === digest && (!cutoff || migrated.createdAt > cutoff))
    return migrated.owner;
};
