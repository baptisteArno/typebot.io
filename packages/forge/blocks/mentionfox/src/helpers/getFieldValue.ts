export const getFieldValue = (
  record: Record<string, unknown>,
  fieldName: string,
): unknown =>
  fieldName
    .split(".")
    .reduce<unknown>(
      (current, key) =>
        typeof current === "object" && current !== null
          ? (current as Record<string, unknown>)[key]
          : undefined,
      record,
    );
