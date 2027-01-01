/**
 * The first engine replaces the variables of a block in the browser, so its
 * routes receive the result. It comes from the saved text when everything
 * around the variables is unchanged.
 */
export const isFilledFromTemplate = (
  value: string,
  template: string | undefined,
) => {
  const parts = (template ?? "").split(/\{\{.*?\}\}/g);
  if (parts.length === 1) return value === parts[0];
  if (!value.startsWith(parts[0])) return false;
  let offset = parts[0].length;
  for (const part of parts.slice(1, -1)) {
    const next = value.indexOf(part, offset);
    if (next < 0) return false;
    offset = next + part.length;
  }
  return value.slice(offset).endsWith(parts[parts.length - 1]);
};
