import { useGoogleSheetsReconnectResult } from "@/features/blocks/integrations/googleSheets/hooks/useGoogleSheetsReconnectResult";
import { WorkspaceSettingsPage } from "@/features/workspace/components/WorkspaceSettingsPage";

export default function Page() {
  useGoogleSheetsReconnectResult();
  return <WorkspaceSettingsPage />;
}
