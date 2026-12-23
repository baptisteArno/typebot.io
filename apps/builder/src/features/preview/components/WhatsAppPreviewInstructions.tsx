import { useMutation } from "@tanstack/react-query";
import { Button } from "@typebot.io/ui/components/Button";
import { ArrowUpRight01Icon } from "@typebot.io/ui/icons/ArrowUpRight01Icon";
import { Book02Icon } from "@typebot.io/ui/icons/Book02Icon";
import { cn } from "@typebot.io/ui/lib/cn";
import QRCode from "qrcode";
import { useState } from "react";
import { ButtonLink } from "@/components/ButtonLink";
import { useEditor } from "@/features/editor/providers/EditorProvider";
import { useTypebot } from "@/features/editor/providers/TypebotProvider";
import { orpc } from "@/lib/queryClient";

export const WhatsAppPreviewInstructions = ({
  className,
}: {
  className?: string;
}) => {
  const { typebot, save } = useTypebot();
  const { startPreviewFrom } = useEditor();
  const [startLink, setStartLink] = useState<{ url: string; qrCode: string }>();

  const { mutate, isPending } = useMutation(
    orpc.whatsApp.startWhatsAppPreview.mutationOptions({
      onSuccess: async ({ startUrl }) =>
        setStartLink({
          url: startUrl,
          qrCode: await QRCode.toDataURL(startUrl, { width: 480, margin: 2 }),
        }),
    }),
  );

  const createStartLink = async () => {
    if (!typebot) return;
    if ((await save()) === "failed") return;
    mutate({
      typebotId: typebot.id,
      startFrom:
        startPreviewFrom?.type === "group"
          ? { type: "group", groupId: startPreviewFrom.id }
          : startPreviewFrom?.type === "event"
            ? { type: "event", eventId: startPreviewFrom.id }
            : undefined,
    });
  };

  return (
    <div
      className={cn(
        "flex flex-col gap-4 overflow-y-auto w-full px-1",
        className,
      )}
    >
      <div className="flex items-center gap-2 justify-end">
        <p className="text-sm">Need help?</p>
        <ButtonLink
          href="https://docs.typebot.com/deploy/whatsapp/overview"
          size="sm"
          variant="secondary"
        >
          <Book02Icon />
          Check the docs
        </ButtonLink>
      </div>
      {startLink ? (
        <div className="flex flex-col items-center gap-4 animate-in fade-in-0 slide-in-from-bottom-2">
          <img
            src={startLink.qrCode}
            alt="QR code that opens WhatsApp with the message to send"
            className="size-60 rounded-lg border"
          />
          <p className="text-sm text-center text-balance">
            Scan this code with your phone, then send the prefilled message to
            start the chat.
          </p>
          <ButtonLink href={startLink.url} target="_blank" variant="secondary">
            Open WhatsApp on this computer
            <ArrowUpRight01Icon />
          </ButtonLink>
          <p className="text-sm text-center text-balance text-gray-11">
            Edited your bot? Send the same message again to restart the chat.
          </p>
        </div>
      ) : (
        <Button disabled={isPending} onClick={createStartLink}>
          Start the chat
        </Button>
      )}
    </div>
  );
};
