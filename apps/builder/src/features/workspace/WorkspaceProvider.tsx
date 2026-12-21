import { useMutation, useQuery } from "@tanstack/react-query";
import { byId } from "@typebot.io/lib/utils";
import type { Workspace } from "@typebot.io/workspaces/schemas";
import { useRouter } from "next/router";
import type { ReactNode } from "react";
import { createContext, useContext, useEffect, useMemo, useState } from "react";
import { orpc, queryClient } from "@/lib/queryClient";
import { toast } from "@/lib/toast";
import { useTypebot } from "../editor/providers/TypebotProvider";
import { useUser } from "../user/hooks/useUser";
import type { InAppWorkspace } from "./api/handleGetWorkspace";
import { workspaceSettingsRoute } from "./constants";
import { parseNewName } from "./helpers/parseNewName";
import { setWorkspaceIdInLocalStorage } from "./helpers/setWorkspaceIdInLocalStorage";

export type WorkspaceInApp = InAppWorkspace;

type WorkspaceUpdateProps = {
  icon?: string;
  name?: string;
};

const workspaceContext = createContext<{
  workspaces: Pick<Workspace, "id" | "name" | "icon" | "plan">[];
  workspace?: WorkspaceInApp;
  isLoadingWorkspaces: boolean;
  hasWorkspaceError: boolean;
  currentUserMode?: "read" | "write" | "guest";
  switchWorkspace: (workspaceId: string) => void;
  createWorkspace: (name?: string) => Promise<void>;
  updateWorkspace: (updates: WorkspaceUpdateProps) => void;
  deleteCurrentWorkspace: () => Promise<void>;
  //@ts-expect-error
}>({});

type WorkspaceContextProps = {
  typebotId?: string;
  children: ReactNode;
};

export const WorkspaceProvider = ({
  typebotId,
  children,
}: WorkspaceContextProps) => {
  const {
    pathname,
    query,
    push,
    isReady: isRouterReady,
    replace,
  } = useRouter();
  const { user } = useUser();
  const userId = user?.id;
  const [workspaceId, setWorkspaceId] = useState<string | undefined>();

  const { typebot } = useTypebot();

  const { data: workspacesData, isPending: isLoadingWorkspaces } = useQuery(
    orpc.workspace.listWorkspaces.queryOptions({
      enabled: !!user,
    }),
  );
  const workspaces = useMemo(
    () => workspacesData?.workspaces ?? [],
    [workspacesData?.workspaces],
  );

  const { data: workspaceData, isError: hasWorkspaceError } = useQuery(
    orpc.workspace.getWorkspace.queryOptions({
      input: { workspaceId: workspaceId as string },
      enabled: !!workspaceId,
    }),
  );

  const workspace = workspaceData?.workspace;

  const createWorkspaceMutation = useMutation(
    orpc.workspace.createWorkspace.mutationOptions({
      onError: (error) => toast({ description: error.message }),
      onSuccess: async () => {
        queryClient.invalidateQueries({
          queryKey: orpc.workspace.listWorkspaces.key(),
        });
      },
    }),
  );

  const updateWorkspaceMutation = useMutation(
    orpc.workspace.updateWorkspace.mutationOptions({
      onError: (error) => toast({ description: error.message }),
      onSuccess: async () => {
        if (!workspaceId) return;
        queryClient.invalidateQueries({
          queryKey: orpc.workspace.getWorkspace.key({
            input: { workspaceId },
          }),
        });
      },
    }),
  );

  const deleteWorkspaceMutation = useMutation(
    orpc.workspace.deleteWorkspace.mutationOptions({
      onError: (error) => toast({ description: error.message }),
      onSuccess: async () => {
        queryClient.invalidateQueries({
          queryKey: orpc.workspace.listWorkspaces.key(),
        });
        setWorkspaceId(undefined);
      },
    }),
  );

  useEffect(() => {
    if (
      pathname === "/signin" ||
      !isRouterReady ||
      !workspaces ||
      workspaces.length === 0 ||
      (typebotId && !typebot?.workspaceId)
    )
      return;

    const pathWorkspaceId = pathname.startsWith("/w/")
      ? query.workspaceId?.toString()
      : undefined;

    if (
      pathname === workspaceSettingsRoute &&
      !workspaces.some((item) => item.id === pathWorkspaceId)
    )
      return;

    if (workspaceId) {
      const currentWorkspace = workspaces.find(byId(workspaceId));
      // Workspace was just deleted
      if (!currentWorkspace) {
        setWorkspaceIdInLocalStorage(workspaces[0].id);
        setWorkspaceId(workspaces[0].id);
      }
      // Sync workspace to path when on /w/ route and path has different workspace
      else if (pathWorkspaceId && pathWorkspaceId !== workspaceId) {
        const pathWorkspace = workspaces.find(byId(pathWorkspaceId));
        if (pathWorkspace) {
          setWorkspaceIdInLocalStorage(pathWorkspaceId);
          setWorkspaceId(pathWorkspaceId);
        }
      }
      return;
    }

    const lastWorspaceId =
      pathWorkspaceId ??
      typebot?.workspaceId ??
      query.workspaceId?.toString() ??
      localStorage.getItem("workspaceId");

    const defaultWorkspaceId = lastWorspaceId
      ? workspaces.find(byId(lastWorspaceId))?.id
      : workspaces[0].id;

    const newWorkspaceId = defaultWorkspaceId ?? workspaces[0].id;
    setWorkspaceIdInLocalStorage(newWorkspaceId);
    setWorkspaceId(newWorkspaceId);
  }, [
    isRouterReady,
    pathname,
    query.workspaceId,
    typebot?.workspaceId,
    typebotId,
    userId,
    workspaceId,
    workspaces,
  ]);

  useEffect(() => {
    if (
      pathname === workspaceSettingsRoute &&
      query.workspaceId !== workspace?.id
    )
      return;
    if (workspace?.isSuspended) {
      if (
        pathname === "/suspended" ||
        (!workspace.isPastDue && pathname === workspaceSettingsRoute)
      )
        return;
      push("/suspended");
      return;
    }
    if (workspace?.isPastDue) {
      if (pathname === "/past-due") return;
      push("/past-due");
      return;
    }
  }, [
    pathname,
    push,
    query.workspaceId,
    workspace?.id,
    workspace?.isPastDue,
    workspace?.isSuspended,
  ]);

  const switchWorkspace = (newWorkspaceId: string) => {
    setWorkspaceIdInLocalStorage(newWorkspaceId);
    setWorkspaceId(newWorkspaceId);
    replace(`/w/${newWorkspaceId}/typebots`);
  };

  const createWorkspace = async (userFullName?: string) => {
    if (!workspaces) return;
    const name = parseNewName(userFullName, workspaces);
    const { workspace } = await createWorkspaceMutation.mutateAsync({ name });
    setTimeout(() => {
      switchWorkspace(workspace.id);
    }, 1000);
  };

  const updateWorkspace = (updates: WorkspaceUpdateProps) => {
    if (!workspaceId) return;
    updateWorkspaceMutation.mutate({
      workspaceId,
      ...updates,
    });
  };

  const deleteCurrentWorkspace = async () => {
    if (!workspaceId || !workspaces || workspaces.length < 2) return;
    await deleteWorkspaceMutation.mutateAsync({ workspaceId });
  };

  return (
    <workspaceContext.Provider
      value={{
        workspaces,
        isLoadingWorkspaces,
        hasWorkspaceError:
          hasWorkspaceError && workspaceId === query.workspaceId,
        workspace,
        currentUserMode: workspaceData?.currentUserMode,
        switchWorkspace,
        createWorkspace,
        updateWorkspace,
        deleteCurrentWorkspace,
      }}
    >
      {children}
    </workspaceContext.Provider>
  );
};

export const useWorkspace = () => useContext(workspaceContext);
