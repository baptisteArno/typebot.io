import { Button } from "@typebot.io/ui/components/Button";
import { Dialog } from "@typebot.io/ui/components/Dialog";
import { Field } from "@typebot.io/ui/components/Field";
import { Input } from "@typebot.io/ui/components/Input";
import { useOpenControls } from "@typebot.io/ui/hooks/useOpenControls";
import { type FormEvent, useEffect, useState } from "react";
import { z } from "zod";
import { GoogleLogo } from "@/components/GoogleLogo";

type Props = {
  workspaceId: string;
  credentialsId: string;
  expectedEmail: string;
  label: string;
};

export const GoogleSheetsReconnectButton = ({
  workspaceId,
  credentialsId,
  expectedEmail,
  label,
}: Props) => {
  const [email, setEmail] = useState("");
  const [isStarting, setIsStarting] = useState(false);
  const [failed, setFailed] = useState(false);
  const controls = useOpenControls();

  useEffect(() => {
    if (!isStarting) return;
    const onPageShow = (event: PageTransitionEvent) => {
      if (event.persisted) setIsStarting(false);
    };
    window.addEventListener("pageshow", onPageShow);
    return () => window.removeEventListener("pageshow", onPageShow);
  }, [isStarting]);

  if (!z.string().email().safeParse(expectedEmail).success)
    return (
      <p className="max-w-xs text-sm text-gray-11">
        The original email is missing. Add a connection, select it in each
        affected bot and republish.
      </p>
    );

  const startReconnection = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (isStarting) return;
    setIsStarting(true);
    setFailed(false);
    try {
      // The builder's form-action policy only allows same-origin destinations.
      const response = await fetch("/api/credentials/google-sheets/reconnect", {
        method: "POST",
        redirect: "error",
        body: new URLSearchParams({
          workspaceId,
          credentialsId,
          email,
          redirectUrl: window.location.href,
        }),
      });
      if (!response.ok) throw new Error();
      const { consentUrl } = await response.json();
      window.location.assign(consentUrl);
    } catch {
      setFailed(true);
      setIsStarting(false);
    }
  };

  return (
    <Dialog.Root
      isOpen={controls.isOpen}
      onClose={() => {
        if (!isStarting) controls.onClose();
      }}
      onCloseComplete={() => {
        setEmail("");
        setFailed(false);
      }}
    >
      <Button size="sm" variant="secondary" onClick={controls.onOpen}>
        Reconnect
      </Button>
      <Dialog.Popup>
        <Dialog.Title>Reconnect Google Sheets</Dialog.Title>
        <p>
          Every bot using <strong className="break-all">{label}</strong> will
          use this connection immediately. You won’t need to republish.
        </p>
        <p>
          For older connections, Typebot can only check the email address.
          Confirm it still belongs to the original account.
        </p>
        <form
          method="post"
          className="flex flex-col gap-4"
          onSubmit={startReconnection}
        >
          <Field.Root>
            <Field.Label>Type the Google account email to confirm</Field.Label>
            <Input
              name="email"
              type="email"
              autoComplete="off"
              value={email}
              required
              disabled={isStarting}
              onChange={(event) => setEmail(event.target.value)}
            />
          </Field.Root>
          {failed && (
            <p role="alert">
              Couldn’t start Google sign-in. Reload your workspace and try
              again.
            </p>
          )}
          <Dialog.Footer>
            <Button
              type="button"
              variant="secondary"
              disabled={isStarting}
              onClick={controls.onClose}
            >
              Cancel
            </Button>
            <Button
              type="submit"
              disabled={
                isStarting ||
                !email.trim() ||
                email.trim().toLowerCase() !== expectedEmail.toLowerCase()
              }
            >
              <GoogleLogo />
              Continue with Google
            </Button>
          </Dialog.Footer>
        </form>
      </Dialog.Popup>
    </Dialog.Root>
  );
};
