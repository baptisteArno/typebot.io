import { BubbleBlockType } from "@typebot.io/blocks-bubbles/constants";
import type { ContinueBotFlowResponse } from "../types";

// History is ordered by index. Non-negative blockIndex values group the
// variables written together. Reserve one group for a text reply consumed
// by On Reply so replay never mistakes a prefill or a rejected input for it.
export const terminalReplyBlockIndex = -1;

export const isTerminalReply = (
  {
    newSessionState: { returnMark },
    input,
    clientSideActions,
    messages,
  }: ContinueBotFlowResponse,
  blockId: string,
) =>
  returnMark?.status === "pending" &&
  returnMark.blockId === blockId &&
  returnMark.autoResumeMessage?.type === "text" &&
  !input &&
  !clientSideActions?.some((action) => action.expectsDedicatedReply) &&
  !messages.some(
    (message) =>
      message.type === "custom-embed" ||
      (message.type === BubbleBlockType.EMBED &&
        message.content.waitForEvent?.isEnabled),
  );
