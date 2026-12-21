import { useQuery } from "@tanstack/react-query";
import { useTranslate } from "@tolgee/react";
import { Avatar } from "@typebot.io/ui/components/Avatar";
import { Button } from "@typebot.io/ui/components/Button";
import { Dialog } from "@typebot.io/ui/components/Dialog";
import { EmojiOrImageIcon } from "@typebot.io/ui/components/EmojiOrImageIcon";
import { useOpenControls } from "@typebot.io/ui/hooks/useOpenControls";
import { CreditCardIcon } from "@typebot.io/ui/icons/CreditCardIcon";
import { HardDriveIcon } from "@typebot.io/ui/icons/HardDriveIcon";
import { Settings01Icon } from "@typebot.io/ui/icons/Settings01Icon";
import { UsersIcon } from "@typebot.io/ui/icons/UsersIcon";
import { Wallet01Icon } from "@typebot.io/ui/icons/Wallet01Icon";
import Link from "next/link";
import { useRouter } from "next/router";
import { NotFoundPage } from "@/components/NotFoundPage";
import { BillingSettingsLayout } from "@/features/billing/components/BillingSettingsLayout";
import { CredentialsSettingsForm } from "@/features/credentials/components/CredentialsSettingsForm";
import { DashboardContent } from "@/features/dashboard/components/DashboardContent";
import { FolderPage } from "@/features/folders/components/FolderPage";
import { TemplatesPage } from "@/features/templates/components/TemplatesPage";
import { MyAccountForm } from "@/features/user/components/MyAccountForm";
import { UserPreferencesForm } from "@/features/user/components/UserPreferencesForm";
import { useUser } from "@/features/user/hooks/useUser";
import { orpc } from "@/lib/queryClient";
import packageJson from "../../../../../../package.json";
import { workspaceSettingsTabs } from "../constants";
import { getWorkspaceSettingsOrigin } from "../helpers/getWorkspaceSettingsOrigin";
import { getWorkspaceSettingsPath } from "../helpers/getWorkspaceSettingsPath";
import type { WorkspaceSettingsOrigin, WorkspaceSettingsTab } from "../types";
import { useWorkspace, type WorkspaceInApp } from "../WorkspaceProvider";
import { PeopleList } from "./PeopleList";
import { SuspendedWorkspace } from "./SuspendedWorkspace";
import { WorkspaceSettingsForm } from "./WorkspaceSettingsForm";

export const WorkspaceSettingsPage = () => {
  const { t } = useTranslate();
  const router = useRouter();
  const { user } = useUser();
  const {
    workspace,
    workspaces,
    currentUserMode,
    isLoadingWorkspaces,
    hasWorkspaceError,
  } = useWorkspace();
  const { isOpen, onClose } = useOpenControls({ defaultIsOpen: true });
  const { workspaceId, tab: segments } = router.query;
  const tab =
    segments === undefined
      ? "account"
      : workspaceSettingsTabs.find(
          (item) =>
            Array.isArray(segments) &&
            segments.length === 1 &&
            item === segments[0],
        );
  const canViewMembers =
    currentUserMode === "read" || currentUserMode === "write";
  const { data: spacesFlag, isLoading: isLoadingSpacesFlag } = useQuery(
    orpc.featureFlags.isEnabled.queryOptions({
      input: { key: "spaces" },
      enabled:
        workspace?.id === workspaceId &&
        canViewMembers &&
        (tab === "members" || tab === "spaces"),
    }),
  );

  if (!router.isReady || !user || isLoadingWorkspaces) return null;
  if (hasWorkspaceError || !workspaces.some((item) => item.id === workspaceId))
    return <NotFoundPage resourceName="Workspace" reloadDashboard />;
  if (!workspace || workspace.id !== workspaceId || workspace.isPastDue)
    return null;
  if (tab === "spaces" && isLoadingSpacesFlag) return null;
  if (!tab || (tab === "spaces" && !spacesFlag?.enabled))
    return <NotFoundPage resourceName="Settings" />;

  const origin =
    canViewMembers && !workspace.isSuspended
      ? getWorkspaceSettingsOrigin(router.query)
      : undefined;
  const background = getSettingsBackground(workspace, origin);
  const settingsHref = (nextTab: WorkspaceSettingsTab) =>
    getWorkspaceSettingsPath(workspace.id, nextTab, origin);

  const accountTabs = [
    {
      tab: "account",
      icon: (
        <Avatar.Root className="size-4">
          <Avatar.Image src={user.image ?? undefined} alt="User" />
          <Avatar.Fallback>{user.name?.charAt(0)}</Avatar.Fallback>
        </Avatar.Root>
      ),
      label: user.name ?? user.email,
      content: <MyAccountForm />,
    },
    {
      tab: "preferences",
      icon: <Settings01Icon />,
      label: t("workspace.settings.modal.menu.preferences.label"),
      content: <UserPreferencesForm />,
    },
    {
      tab: "credentials",
      icon: <Wallet01Icon />,
      label: t("credentials"),
      content: <CredentialsSettingsForm />,
    },
  ] as const;
  const workspaceTabs = (
    [
      {
        tab: "general",
        visible: currentUserMode === "write",
        icon: (
          <EmojiOrImageIcon
            icon={workspace.icon}
            className="size-4.5 text-xl"
            defaultIcon={<HardDriveIcon className="size-full" />}
          />
        ),
        label: t("workspace.settings.modal.menu.settings.label"),
        content: <WorkspaceSettingsForm />,
      },
      {
        tab: "members",
        visible: canViewMembers,
        icon: <UsersIcon />,
        label: t("workspace.settings.modal.menu.members.label"),
        content: (
          <PeopleList
            isSpacesTabVisible={spacesFlag?.enabled === true}
            currentTab={tab === "spaces" ? "spaces" : "members"}
            onTabChange={(nextTab) => router.push(settingsHref(nextTab))}
          />
        ),
      },
      {
        tab: "billing",
        visible: currentUserMode === "write",
        icon: <CreditCardIcon />,
        label: t("workspace.settings.modal.menu.billingAndUsage.label"),
        content: <BillingSettingsLayout />,
      },
    ] as const
  ).filter((item) => item.visible);

  const groups = [
    { title: t("account"), tabs: accountTabs },
    {
      title: t("workspace.settings.modal.menu.workspace.label"),
      tabs: workspaceTabs,
    },
  ];
  const sidebarTab = tab === "spaces" ? "members" : tab;
  const selectedTab = [...accountTabs, ...workspaceTabs].find(
    (item) => item.tab === sidebarTab,
  );
  if (!selectedTab) return <NotFoundPage resourceName="Settings" />;

  return (
    <>
      {background.page}
      <Dialog.Root
        key={workspace.id}
        isOpen={isOpen}
        onClose={onClose}
        onCloseComplete={() => router.replace(background.href)}
      >
        <Dialog.Popup className="p-0 flex flex-row max-w-6xl min-h-full gap-0">
          <div className="flex flex-col gap-8 w-[250px] py-6 border-r justify-between">
            <div className="flex flex-col gap-8">
              {groups.map(
                ({ title, tabs }) =>
                  tabs.length > 0 && (
                    <div key={title} className="flex flex-col gap-2 px-2">
                      <p className="pl-4 text-sm" color="gray.500">
                        {title}
                      </p>
                      {tabs.map((item) => (
                        <Button
                          key={item.tab}
                          variant={selectedTab === item ? "outline" : "ghost"}
                          className="justify-start pl-4"
                          size="sm"
                          render={
                            <Link
                              href={settingsHref(item.tab)}
                              aria-label={item.label ?? undefined}
                              aria-current={
                                selectedTab === item ? "page" : undefined
                              }
                            />
                          }
                        >
                          {item.icon}
                          {item.label}
                        </Button>
                      ))}
                    </div>
                  ),
              )}
            </div>

            <div className="flex justify-center pt-10">
              <p className="text-xs" color="gray.500">
                {t("workspace.settings.modal.menu.version.label", {
                  version: packageJson.version,
                })}
              </p>
            </div>
          </div>

          <div className="flex min-h-0 min-w-0 flex-1 flex-col p-10">
            {selectedTab.content}
          </div>
        </Dialog.Popup>
      </Dialog.Root>
    </>
  );
};

const getSettingsBackground = (
  workspace: WorkspaceInApp,
  origin?: WorkspaceSettingsOrigin,
) => {
  if (workspace.isSuspended)
    return { page: <SuspendedWorkspace />, href: "/suspended" };
  if (origin && "id" in origin)
    return { page: <FolderPage />, href: `/typebots/folders/${origin.id}` };
  if (origin?.from === "create")
    return {
      page: <TemplatesPage />,
      href: {
        pathname: "/typebots/create",
        query: origin.folderId ? { folderId: origin.folderId } : undefined,
      },
    };
  return { page: <DashboardContent />, href: `/w/${workspace.id}/typebots` };
};
