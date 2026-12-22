// Retry only a deadlock or serialization conflict that rolled the transaction
// back. An ambiguous timeout could already have committed.
export const retryTransaction = async <A>(
  run: () => Promise<A>,
): Promise<A> => {
  for (let attempt = 0; ; attempt++) {
    try {
      return await run();
    } catch (error) {
      if (attempt === 2 || !isConflict(error)) throw error;
      await new Promise((resolve) =>
        setTimeout(resolve, (attempt + 1) * 25 + Math.random() * 25),
      );
    }
  }
};

const isConflict = (error: unknown) => {
  if (!error || typeof error !== "object" || !("code" in error)) return false;
  if (error.code === "P2034") return true;
  if (error.code !== "P2010" || !("meta" in error)) return false;
  const meta = error.meta;
  return (
    !!meta &&
    typeof meta === "object" &&
    "code" in meta &&
    ["1213", "40P01", "40001"].includes(String(meta.code))
  );
};
