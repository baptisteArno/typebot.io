export const isSamePhoneNumber = (stored: string, returned: string) => {
  const digits = stored.replace(/\D/g, "");
  return (
    digits.length > 0 &&
    [stored, returned].every((value) => /^\+?[\d ()-]+$/.test(value)) &&
    returned.replace(/\D/g, "") === digits
  );
};
