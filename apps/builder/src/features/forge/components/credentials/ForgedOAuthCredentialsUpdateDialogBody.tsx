import { useMutation, useQuery } from "@tanstack/react-query";
import type { ForgedBlockDefinition } from "@typebot.io/forge-repository/definitions";
import { Button } from "@typebot.io/ui/components/Button";
import { Checkbox } from "@typebot.io/ui/components/Checkbox";
import { Dialog } from "@typebot.io/ui/components/Dialog";
import { Field } from "@typebot.io/ui/components/Field";
import { Input } from "@typebot.io/ui/components/Input";
import { MoreInfoTooltip } from "@typebot.io/ui/components/MoreInfoTooltip";
import { useState } from "react";
import { z } from "zod";
import { CopyInput } from "@/components/inputs/CopyInput";
import { gmailConnectionSchema } from "@/features/credentials/connectionSchemas";
import { useWorkspace } from "@/features/workspace/WorkspaceProvider";
import { orpc, queryClient } from "@/lib/queryClient";
import { toast } from "@/lib/toast";
import { useOAuthPopup } from "./useOAuthPopup";

type Props = {
  credentialsId: string;
  blockDef: ForgedBlockDefinition;
  scope: "workspace" | "user";
  onUpdate: () => void;
};

export const ForgedOAuthCredentialsUpdateDialogBody = ({
  credentialsId,
  blockDef,
  scope,
  onUpdate,
}: Props) => {
  const { workspace } = useWorkspace();

  const { data: existingCredentials, isError } = useQuery(
    orpc.credentials.getCredentials.queryOptions({
      input:
        scope === "user"
          ? { scope, credentialsId }
          : { scope, workspaceId: workspace?.id ?? "", credentialsId },
      enabled: !!workspace?.id,
      gcTime: 0,
      refetchOnWindowFocus: false,
    }),
  );
  const connection = gmailConnectionSchema.safeParse(existingCredentials?.data);
  if (!existingCredentials || !connection.success)
    return (
      <Dialog.Popup>
        <Dialog.Title>Reconnect {blockDef.auth?.name}</Dialog.Title>
        <Dialog.CloseButton />
        <p>
          {isError || existingCredentials
            ? "Could not load this connection. Reopen it and try again."
            : "Loading…"}
        </p>
      </Dialog.Popup>
    );
  return (
    <GmailForm
      key={connection.data.version}
      connection={connection.data}
      initialName={existingCredentials.name}
      {...{ credentialsId, blockDef, scope, onUpdate }}
    />
  );
};

const GmailForm = ({
  credentialsId,
  blockDef,
  scope,
  onUpdate,
  initialName,
  connection,
}: Props & {
  initialName: string;
  connection: z.infer<typeof gmailConnectionSchema>;
}) => {
  const { workspace } = useWorkspace();
  const [name, setName] = useState(initialName);
  const [confirmFirstLink, setConfirmFirstLink] = useState(false);
  const [email, setEmail] = useState(connection.email ?? "");
  const [clientId, setClientId] = useState(connection.client?.id ?? "");
  const [clientSecret, setClientSecret] = useState("");
  const [tab, setTab] = useState<"default" | "your-app">(
    connection.client ||
      !blockDef.auth ||
      !("defaultClientEnvKeys" in blockDef.auth)
      ? "your-app"
      : "default",
  );
  const { mutate, isPending } = useMutation(
    orpc.credentials.updateOAuthCredentials.mutationOptions({
      onError: (err) => {
        toast({
          description: err.message,
        });
      },
      onSuccess: (_data) => {
        queryClient.invalidateQueries({
          queryKey: orpc.credentials.listCredentials.key(),
        });
        queryClient.invalidateQueries({
          queryKey: orpc.credentials.getCredentials.key(),
        });
        onUpdate();
      },
    }),
  );

  const handleOAuthSuccess = (code: string) => {
    if (!workspace) return;
    mutate({
      name,
      blockType: "gmail",
      expectedEmail: email.trim(),
      confirmFirstLink: confirmFirstLink ? true : undefined,
      version: connection.version,
      scope,
      workspaceId: workspace.id,
      credentialsId,
      code,
      customClient:
        tab === "your-app"
          ? {
              id: clientId.trim(),
              secret: clientSecret.trim(),
            }
          : undefined,
    });
  };

  const { openOAuthPopup, isAuthorizing } = useOAuthPopup({
    blockId: blockDef.id,
    clientId: tab === "your-app" ? clientId.trim() : undefined,
    workspace: workspace ?? null,
    onSuccess: handleOAuthSuccess,
  });

  if (!blockDef.auth) return null;
  return (
    <Dialog.Popup>
      <Dialog.Title>
        {connection.email ? "Reconnect" : "Link"} {blockDef.auth.name}
      </Dialog.Title>
      <Dialog.CloseButton />
      <Field.Root>
        <Field.Label>
          Label
          <MoreInfoTooltip>{`Choose a name to identify this ${blockDef.auth.name}`}</MoreInfoTooltip>
        </Field.Label>
        <Input onValueChange={setName} value={name} placeholder="My account" />
      </Field.Root>
      <Field.Root>
        <Field.Label>Google account</Field.Label>
        <Input
          type="email"
          placeholder="you@example.com"
          value={email}
          readOnly={!!connection.email}
          onValueChange={(value) => {
            setEmail(value);
            setConfirmFirstLink(false);
          }}
        />
        <Field.Description>
          {connection.email
            ? "Choose this account in Google to keep your bots connected."
            : "Typebot did not save the original address. The account you link will be used by every bot using this connection."}
        </Field.Description>
      </Field.Root>
      {!connection.email && (
        <label
          htmlFor="confirm-gmail-account"
          className="flex items-center gap-2 text-sm"
        >
          <Checkbox
            id="confirm-gmail-account"
            checked={confirmFirstLink}
            onCheckedChange={setConfirmFirstLink}
          />
          I confirm this is the original Google account.
        </label>
      )}
      {"defaultClientEnvKeys" in blockDef.auth ? (
        <div className="flex gap-4 w-full items-center">
          <p>OAuth app</p>
          <div className="flex gap-2">
            <Button
              variant={tab === "default" ? "outline" : "ghost"}
              onClick={() => setTab("default")}
            >
              Default
            </Button>
            <Button
              variant={tab === "your-app" ? "outline" : "ghost"}
              onClick={() => setTab("your-app")}
            >
              Yours
            </Button>
          </div>
        </div>
      ) : null}
      {tab === "your-app" ? (
        <div className="flex flex-col gap-2">
          <span>Redirect URL</span>
          <CopyInput value={`${document.location.origin}/oauth/redirect`} />
          <Field.Root>
            <Field.Label>Client ID</Field.Label>
            <Input onValueChange={setClientId} value={clientId} />
          </Field.Root>
          <Field.Root>
            <Field.Label>Client secret</Field.Label>
            <Input
              type="password"
              autoComplete="new-password"
              onValueChange={setClientSecret}
              value={clientSecret}
            />
          </Field.Root>
        </div>
      ) : null}

      <Dialog.Footer>
        <Button
          variant="outline-secondary"
          onClick={openOAuthPopup}
          disabled={
            !name.trim() ||
            (!connection.email && !confirmFirstLink) ||
            !z.string().email().safeParse(email.trim()).success ||
            isPending ||
            (tab === "your-app" &&
              (!clientId.trim() || !clientSecret.trim())) ||
            isAuthorizing
          }
        >
          <blockDef.LightLogo />
          {connection.email
            ? isPending
              ? "Reconnecting…"
              : "Reconnect"
            : isPending
              ? "Linking…"
              : "Link account"}
        </Button>
      </Dialog.Footer>
    </Dialog.Popup>
  );
};
