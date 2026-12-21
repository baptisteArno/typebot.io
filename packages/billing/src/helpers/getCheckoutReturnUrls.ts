export const getCheckoutReturnUrls = (
  returnUrl: string,
  plan: "STARTER" | "PRO",
) => {
  const success = new URL(returnUrl);
  success.searchParams.set("stripe", plan);
  success.searchParams.set("success", "true");
  const cancel = new URL(returnUrl);
  cancel.searchParams.set("stripe", "cancel");
  cancel.searchParams.delete("success");
  return { success_url: success.href, cancel_url: cancel.href };
};
