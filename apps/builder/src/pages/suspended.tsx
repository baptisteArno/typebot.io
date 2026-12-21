import { useRouter } from "next/router";
import { useEffect } from "react";
import { SuspendedWorkspace } from "@/features/workspace/components/SuspendedWorkspace";
import { useWorkspace } from "@/features/workspace/WorkspaceProvider";

export default function Page() {
  const { replace } = useRouter();
  const { workspace } = useWorkspace();

  useEffect(() => {
    if (!workspace || workspace.isSuspended) return;
    replace(workspace.id ? `/w/${workspace.id}/typebots` : "/typebots");
  }, [replace, workspace]);

  return <SuspendedWorkspace />;
}
