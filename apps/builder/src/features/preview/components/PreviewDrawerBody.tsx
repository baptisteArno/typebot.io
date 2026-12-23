import type { JSX } from "react";
import { useEditor } from "@/features/editor/providers/EditorProvider";
import type { runtimes } from "../data";
import { ApiPreviewInstructions } from "./ApiPreviewInstructions";
import { WebPreview } from "./WebPreview";
import { WhatsAppPreviewInstructions } from "./WhatsAppPreviewInstructions";

type Props = {
  runtime: (typeof runtimes)[number]["name"];
};

export const PreviewDrawerBody = ({ runtime }: Props): JSX.Element => {
  const { startPreviewFrom } = useEditor();

  switch (runtime) {
    case "Web": {
      return <WebPreview />;
    }
    case "WhatsApp": {
      return <WhatsAppPreviewInstructions key={startPreviewFrom?.id} />;
    }
    case "API": {
      return <ApiPreviewInstructions className="pt-4" />;
    }
  }
};
