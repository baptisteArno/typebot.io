import { useRouter } from "next/router";
import { useGoogleSheetsReconnectResult } from "@/features/blocks/integrations/googleSheets/hooks/useGoogleSheetsReconnectResult";
import { DashboardPage } from "@/features/dashboard/components/DashboardPage";

export default function Page() {
  const router = useRouter();
  const workspaceId = router.query.workspaceId?.toString();
  useGoogleSheetsReconnectResult();

  if (!workspaceId) return null;

  return <DashboardPage />;
}
