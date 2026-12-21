import { useTranslate } from "@tolgee/react";
import { LoaderCircleIcon } from "@typebot.io/ui/icons/LoaderCircleIcon";
import { Seo } from "@/components/Seo";
import { FolderContent } from "@/features/folders/components/FolderContent";
import { TypebotDndProvider } from "@/features/folders/TypebotDndProvider";
import { useWorkspace } from "@/features/workspace/WorkspaceProvider";
import { DashboardHeader } from "./DashboardHeader";

export const DashboardContent = ({
  isLoading = false,
}: {
  isLoading?: boolean;
}) => {
  const { t } = useTranslate();
  const { workspace } = useWorkspace();

  return (
    <div className="flex flex-col gap-2 min-h-screen">
      <Seo title={workspace?.name ?? t("dashboard.title")} />
      <DashboardHeader />
      <TypebotDndProvider>
        {isLoading ? (
          <div className="flex flex-col w-full justify-center pt-10 gap-6">
            <p>{t("dashboard.redirectionMessage")}</p>
            <LoaderCircleIcon className="animate-spin" />
          </div>
        ) : (
          <FolderContent folder={null} />
        )}
      </TypebotDndProvider>
    </div>
  );
};
