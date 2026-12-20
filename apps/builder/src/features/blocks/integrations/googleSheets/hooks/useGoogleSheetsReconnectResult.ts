import { useRouter } from "next/router";
import { useEffect } from "react";
import { toast } from "@/lib/toast";
import {
  type GoogleSheetsReconnectResult,
  googleSheetsReconnectResultSchema,
} from "../googleSheetsReconnectResult";

export const useGoogleSheetsReconnectResult = () => {
  const router = useRouter();
  const result = googleSheetsReconnectResultSchema.safeParse(
    router.query.sheetsReconnect,
  ).data;
  useEffect(() => {
    if (!result) return;
    const { sheetsReconnect: _, ...query } = router.query;
    void router
      .replace({ pathname: router.pathname, query }, undefined, {
        shallow: true,
      })
      .then((navigated) => {
        if (!navigated) return;
        showReconnectionResult(result);
      });
  }, [router, result]);
};

const showReconnectionResult = (result: GoogleSheetsReconnectResult) => {
  if (result === "connected")
    toast({
      type: "success",
      title: "Google Sheets reconnected",
      description: "Your bots can use the connection without republishing.",
    });
  else if (result !== "cancelled")
    toast({
      title: "Google Sheets wasn’t reconnected",
      description:
        result === "original-account-required"
          ? "Use the original Google account and grant all permissions."
          : result === "connection-changed"
            ? "The connection changed while you were away. Check it in Settings → Credentials before trying again."
            : "Retry from Settings → Credentials with the original account and all permissions.",
    });
};
