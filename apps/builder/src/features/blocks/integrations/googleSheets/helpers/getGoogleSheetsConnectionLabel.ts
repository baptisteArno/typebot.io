type Connection = { id: string; name: string };

export const getGoogleSheetsConnectionLabel = (
  connection: Connection,
  connections: Connection[],
) => {
  const duplicates = connections.filter(
    ({ id, name }) =>
      id !== connection.id &&
      name.toLowerCase() === connection.name.toLowerCase(),
  );
  if (!duplicates.length) return connection.name;
  const suffix = connection.id.slice(-6);
  const reference = duplicates.some(({ id }) => id.endsWith(suffix))
    ? connection.id
    : suffix;
  return `${connection.name} · #${reference}`;
};
