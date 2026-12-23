import { useQuery } from "@tanstack/react-query";
import { whatsAppConnectionSchema } from "@/features/credentials/connectionSchemas";
import { useWorkspace } from "@/features/workspace/WorkspaceProvider";
import { orpc } from "@/lib/queryClient";

export const useWhatsAppConnection = ({
  credentialsId,
  scope,
  enabled = true,
}: {
  credentialsId: string;
  scope: "workspace" | "user";
  enabled?: boolean;
}) => {
  const { workspace } = useWorkspace();
  const { data, isError } = useQuery(
    orpc.credentials.getCredentials.queryOptions({
      input:
        scope === "user"
          ? { scope, credentialsId }
          : { scope, workspaceId: workspace?.id ?? "", credentialsId },
      enabled: enabled && (scope === "user" || !!workspace?.id),
      gcTime: 0,
      refetchOnWindowFocus: false,
      refetchOnReconnect: false,
    }),
  );
  const connection = whatsAppConnectionSchema.safeParse(data?.data).data;

  return {
    name: data?.name,
    connection,
    isUnavailable: isError || (!!data && !connection),
  };
};
