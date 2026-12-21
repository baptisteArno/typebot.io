import { useTranslate } from "@tolgee/react";
import { isNotDefined } from "@typebot.io/lib/utils";
import { Button } from "@typebot.io/ui/components/Button";
import { EmojiOrImageIcon } from "@typebot.io/ui/components/EmojiOrImageIcon";
import { HardDriveIcon } from "@typebot.io/ui/icons/HardDriveIcon";
import { Settings01Icon } from "@typebot.io/ui/icons/Settings01Icon";
import Link from "next/link";
import { useRouter } from "next/router";
import { useState } from "react";
import { useUser } from "@/features/user/hooks/useUser";
import { WorkspaceDropdown } from "@/features/workspace/components/WorkspaceDropdown";
import { getWorkspaceSettingsOrigin } from "@/features/workspace/helpers/getWorkspaceSettingsOrigin";
import { getWorkspaceSettingsPath } from "@/features/workspace/helpers/getWorkspaceSettingsPath";
import { useWorkspace } from "@/features/workspace/WorkspaceProvider";

export const DashboardHeader = () => {
  const { t } = useTranslate();
  const { user, logOut } = useUser();
  const { workspace, switchWorkspace, createWorkspace } = useWorkspace();
  const router = useRouter();
  const [isLoggingOut, setIsLoggingOut] = useState(false);

  const openSettings = () => {
    if (!workspace) return;
    const origin = getWorkspaceSettingsOrigin(router.query, router.pathname);
    router.push(getWorkspaceSettingsPath(workspace.id, "account", origin));
  };

  const handleCreateNewWorkspace = () =>
    createWorkspace(user?.name ?? undefined);

  const handleLogout = () => {
    setIsLoggingOut(true);
    logOut();
  };

  return (
    <div className="flex w-full border-b justify-center bg-gray-1 dark:bg-gray-2">
      <div className="flex justify-between items-center h-16 flex-1 max-w-[1000px]">
        <Link href="/typebots" data-testid="typebot-logo">
          <EmojiOrImageIcon
            icon={workspace?.icon}
            className="size-6.25 text-2xl"
            defaultIcon={<HardDriveIcon className="size-full" />}
          />
        </Link>
        <div className="flex items-center gap-2">
          {!workspace?.isPastDue && (
            <Button
              variant="secondary"
              onClick={openSettings}
              disabled={isNotDefined(workspace) || isLoggingOut}
            >
              <Settings01Icon />
              {t("dashboard.header.settingsButton.label")}
            </Button>
          )}
          <WorkspaceDropdown
            isLoggingOut={isLoggingOut}
            currentWorkspace={workspace}
            onLogoutClick={handleLogout}
            onCreateNewWorkspaceClick={handleCreateNewWorkspace}
            onWorkspaceSelected={switchWorkspace}
          />
        </div>
      </div>
    </div>
  );
};
