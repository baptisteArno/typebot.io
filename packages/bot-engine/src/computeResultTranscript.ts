import { BubbleBlockType } from "@typebot.io/blocks-bubbles/constants";
import {
  isBubbleBlock,
  isInputBlock,
  isInputBlockType,
} from "@typebot.io/blocks-core/helpers";
import type { Block } from "@typebot.io/blocks-core/schemas/schema";
import { InputBlockType } from "@typebot.io/blocks-inputs/constants";
import { defaultFileInputOptions } from "@typebot.io/blocks-inputs/file/constants";
import type { InputBlock } from "@typebot.io/blocks-inputs/schema";
import { LogicBlockType } from "@typebot.io/blocks-logic/constants";
import type { ContinueChatResponse } from "@typebot.io/chat-api/schemas";
import type {
  TypebotInSession,
  TypebotInSessionV5,
  TypebotInSessionV6,
} from "@typebot.io/chat-session/schemas";
import { executeCondition } from "@typebot.io/conditions/executeCondition";
import { EventType } from "@typebot.io/events/constants";
import type { ReplyEvent } from "@typebot.io/events/schemas";
import type { Group } from "@typebot.io/groups/schemas";
import { createId } from "@typebot.io/lib/createId";
import { isDefined } from "@typebot.io/lib/utils";
import type { Answer } from "@typebot.io/results/schemas/answers";
import type { SessionStore } from "@typebot.io/runtime-session-store";
import type { Edge } from "@typebot.io/typebot/schemas/edge";
import type {
  SetVariableHistoryItem,
  Variable,
} from "@typebot.io/variables/schemas";
import { createVirtualEdgeId } from "./addPortalEdge";
import { terminalReplyBlockIndex } from "./events/terminalReply";
import { getReplyOutgoingEdge } from "./getReplyOutgoingEdge";
import { isTypebotInSessionAtLeastV6 } from "./helpers/isTypebotInSessionAtLeastV6";
import {
  type BubbleBlockWithDefinedContent,
  parseBubbleBlock,
} from "./parseBubbleBlock";
import type { ParsedReply } from "./types";
import { validateAndParseInputMessage } from "./validateAndParseInputMessage";

// -----------------------------------------------------------------------------
// 🛠️  Queue helpers ────────────────────────────────────────────────────────────
// -----------------------------------------------------------------------------

type QueueIterator<T> = {
  peek: () => T | undefined;
  next: () => T | undefined;
  remainingCount: () => number;
};

const iterator = <T>(items: readonly T[]): QueueIterator<T> => {
  let i = 0;
  return {
    peek: () => items[i],
    next: () => (i < items.length ? items[i++] : undefined),
    remainingCount: () => items.length - i,
  };
};

type SetVarSnapshot = Readonly<
  Pick<
    SetVariableHistoryItem,
    "blockId" | "variableId" | "value" | "blockIndex"
  >
>;

type TranscriptMessage = {
  id: string;
  role: "bot" | "user";
} & (
  | { type: "text"; text: string }
  | { type: "image"; image: string }
  | { type: "video"; video: string }
  | { type: "audio"; audio: string }
);

// Only identifiers, never answer content: answers can hold sensitive data.
type TranscriptReplayDivergence = {
  reason:
    | "answerBlockMismatch"
    | "answerParseFailed"
    | "answersNotReplayed"
    | "replayAborted";
  blockId?: string;
  blockType?: string;
  answerBlockId?: string;
  answerIndex: number;
  remainingAnswersCount: number;
};

type ReplayProgress = {
  userMessageIndex: number;
  divergences: TranscriptReplayDivergence[];
};

export const parseTranscriptMessageText = (
  message: TranscriptMessage,
): string => {
  switch (message.type) {
    case "text":
      return message.text;
    case "image":
      return message.image;
    case "video":
      return message.video;
    case "audio":
      return message.audio;
  }
};

// -----------------------------------------------------------------------------
// 🧮  Public API ────────────────────────────────────────────────────────────────
// -----------------------------------------------------------------------------

export const computeResultTranscript = ({
  typebot,
  answers,
  setVariableHistory,
  visitedEdges,
  currentBlockId,
  sessionStore,
  debug = false,
}: {
  typebot: TypebotInSession;
  answers: Answer[];
  setVariableHistory: SetVarSnapshot[];
  visitedEdges: string[];
  currentBlockId?: string;
  sessionStore: SessionStore;
  debug?: boolean;
}) => {
  const queues = {
    answers: iterator(
      answers.filter((answer) =>
        typebot.groups.some((group) =>
          group.blocks.some(
            (block) => isInputBlock(block) && block.id === answer.blockId,
          ),
        ),
      ),
    ),
    setVariableHistory: iterator(setVariableHistory),
    visitedEdges: iterator(visitedEdges),
  } as const;
  const replayProgress: ReplayProgress = {
    userMessageIndex: 0,
    divergences: [],
  };
  const transcript: TranscriptMessage[] = [];
  const firstEdgeId = getFirstEdgeId(typebot);

  try {
    executeGroup({
      typebotsQueue: [{ typebot }],
      nextGroup: firstEdgeId ? getNextGroup(typebot, firstEdgeId) : undefined,
      currentTranscript: transcript,
      queues,
      currentBlockId,
      sessionStore,
      replayProgress,
      returnEdgeId: undefined,
      debug,
    });
  } catch {
    // Keep what was replayed so far, e.g. when a republished flow loops
    // without asking anything and overflows the stack.
    replayProgress.divergences.push({
      reason: "replayAborted",
      answerIndex: replayProgress.userMessageIndex,
      remainingAnswersCount: queues.answers.remainingCount(),
    });
  }

  const firstAnswerNotReplayed = queues.answers.peek();
  const hasStoppedEarly = replayProgress.divergences.some(
    ({ reason }) =>
      reason === "answerBlockMismatch" || reason === "replayAborted",
  );
  if (firstAnswerNotReplayed && !hasStoppedEarly)
    replayProgress.divergences.push({
      reason: "answersNotReplayed",
      answerBlockId: firstAnswerNotReplayed.blockId,
      answerIndex: replayProgress.userMessageIndex,
      remainingAnswersCount: queues.answers.remainingCount(),
    });

  return { transcript, divergences: replayProgress.divergences };
};

// -----------------------------------------------------------------------------
// 🔍  Helpers ───────────────────────────────────────────────────────────────────
// -----------------------------------------------------------------------------

const getFirstEdgeId = (typebot: TypebotInSession) => {
  if (isTypebotInSessionAtLeastV6(typebot))
    return typebot.events?.[0].outgoingEdgeId;
  return typebot.groups.at(0)?.blocks.at(0)?.outgoingEdgeId;
};

const getNextGroup = (
  typebot: TypebotInSession,
  edgeId: string,
): { group: Group; blockIndex?: number } | undefined => {
  const edge = typebot.edges.find((edge) => edge.id === edgeId);
  if (!edge) return;
  const group = typebot.groups.find((group) => group.id === edge.to.groupId);
  if (!group) return;
  const blockIndex = edge.to.blockId
    ? group.blocks.findIndex((block) => block.id === edge.to.blockId)
    : undefined;
  return { group, blockIndex };
};

const findReplyEvent = (
  typebot: TypebotInSession,
): (ReplyEvent & { outgoingEdgeId: string }) | undefined =>
  typebot.events?.find(
    (event) => event.type === EventType.REPLY && event.outgoingEdgeId,
  ) as (ReplyEvent & { outgoingEdgeId: string }) | undefined;

// -----------------------------------------------------------------------------
// 🚶‍♂️  Graph traversal ──────────────────────────────────────────────────────────
// -----------------------------------------------------------------------------

const executeGroup = (params: {
  currentTranscript: TranscriptMessage[];
  nextGroup: { group: Group; blockIndex?: number } | undefined;
  typebotsQueue: { typebot: TypebotInSession; resumeEdgeId?: string }[];
  queues: {
    answers: QueueIterator<Answer>;
    setVariableHistory: QueueIterator<SetVarSnapshot>;
    visitedEdges: QueueIterator<string>;
  };
  isFirstGroup?: boolean;
  currentBlockId?: string;
  sessionStore: SessionStore;
  replayProgress: ReplayProgress;
  returnEdgeId: string | undefined;
  debug: boolean;
}): TranscriptMessage[] => {
  const {
    currentTranscript,
    nextGroup,
    typebotsQueue,
    queues,
    currentBlockId,
    sessionStore,
    replayProgress,
    returnEdgeId,
    debug,
  } = params;
  if (!nextGroup) return currentTranscript;

  const { answers, setVariableHistory, visitedEdges } = queues;

  for (const block of nextGroup.group.blocks.slice(nextGroup.blockIndex ?? 0)) {
    if (currentBlockId && block.id === currentBlockId && !answers.peek())
      return currentTranscript;

    const typebot = typebotsQueue[0]?.typebot;
    if (!typebot) throw new Error("Typebot not found in session");
    const replyEvent = findReplyEvent(typebot);

    if (
      setVariableHistory.peek()?.blockId === block.id &&
      (!replyEvent || !isInputBlockType(block.type))
    ) {
      applyVariables(setVariableHistory, typebot);
    }

    let nextEdgeId = block.outgoingEdgeId;
    let nextReturnEdgeId = returnEdgeId;

    // ──────────────────────────────────────────────────────────── Bubble blocks
    if (isBubbleBlock(block)) {
      if (!block.content) continue;
      const parsedBubbleBlock = parseBubbleBlock(
        block as BubbleBlockWithDefinedContent,
        {
          version: 2,
          variables: typebot.variables,
          typebotVersion: typebot.version,
          textBubbleContentFormat: "markdown",
          sessionStore,
        },
      );
      const newMessage = parsedBubbleBlock
        ? convertChatMessageToTranscriptMessage(parsedBubbleBlock)
        : null;
      if (newMessage) {
        currentTranscript.push(newMessage);
        if (debug) console.log("[bot]", parseTranscriptMessageText(newMessage));
      }
    }
    // ──────────────────────────────────────────────────────────── Input blocks
    // A skipped optional file upload saves no answer: the replay moves on to
    // the block's outgoing edge like the runtime did.
    else if (
      isInputBlock(block) &&
      !isSkippedOptionalFileInput(block, answers.peek())
    ) {
      const answer = answers.peek();
      if (!answer) {
        if (block.type !== InputBlockType.TEXT || !replyEvent) break;
        // Prefills are recorded against the first block, which may be this input.
        let reply = setVariableHistory.peek();
        while (
          reply?.blockId === block.id &&
          reply.blockIndex !== terminalReplyBlockIndex
        ) {
          applyVariables(setVariableHistory, typebot);
          reply = setVariableHistory.peek();
        }
        if (
          reply?.blockId !== block.id ||
          reply.variableId !== replyEvent.options?.contentVariableId ||
          typeof reply.value !== "string"
        )
          break;

        const eventGroup = getNextGroup(typebot, replyEvent.outgoingEdgeId);
        if (!eventGroup) break;
        applyVariables(setVariableHistory, typebot);
        currentTranscript.push({
          id: `${block.id}-${replayProgress.userMessageIndex}`,
          role: "user",
          type: "text",
          text: reply.value,
        });
        return executeGroup({
          ...params,
          nextGroup: eventGroup,
          returnEdgeId: undefined,
        });
      }

      // The replay re-evaluates the flow, so it can reach another input block
      // than the one the user answered. Stop there rather than feeding the
      // answer to the wrong block.
      if (answer.blockId !== block.id) {
        replayProgress.divergences.push({
          reason: "answerBlockMismatch",
          blockId: block.id,
          blockType: block.type,
          answerBlockId: answer.blockId,
          answerIndex: replayProgress.userMessageIndex,
          remainingAnswersCount: answers.remainingCount(),
        });
        return currentTranscript;
      }
      answers.next();
      const answerIndex = replayProgress.userMessageIndex;
      replayProgress.userMessageIndex += 1;

      const inputMessage = isAudioClipAnswer(answer, {
        block,
        typebotId: typebot.id,
      })
        ? { type: "audio" as const, url: answer.content }
        : {
            type: "text" as const,
            text: answer.content,
            attachedFileUrls: answer.attachedFileUrls,
          };

      // Mirrors the runtime: an audio clip is saved in its own variable and
      // leaves the input variable untouched.
      if (
        inputMessage.type === "audio" &&
        block.type === InputBlockType.TEXT &&
        block.options?.audioClip?.saveVariableId
      ) {
        const audioClipVariableId = block.options.audioClip.saveVariableId;
        typebot.variables = typebot.variables.map((variable) =>
          variable.id === audioClipVariableId
            ? { ...variable, value: inputMessage.url }
            : variable,
        );
      }

      // variable binding
      if (inputMessage.type === "text" && block.options?.variableId) {
        const replyVar = typebot.variables.find(
          (v) => v.id === block.options?.variableId,
        );
        if (replyVar) {
          typebot.variables = typebot.variables.map((v) =>
            v.id === replyVar.id ? { ...v, value: answer.content } : v,
          );
        }
      }

      // attachments (TEXT blocks only for now)
      if (
        block.type === InputBlockType.TEXT &&
        block.options?.attachments?.isEnabled &&
        block.options.attachments.saveVariableId &&
        answer.attachedFileUrls &&
        answer.attachedFileUrls.length > 0
      ) {
        const variable = typebot.variables.find(
          (v) => v.id === block.options!.attachments!.saveVariableId,
        );
        if (variable) {
          typebot.variables = typebot.variables.map((v) =>
            v.id === variable.id
              ? {
                  ...v,
                  value: Array.isArray(variable.value)
                    ? variable.value.concat(answer.attachedFileUrls!)
                    : answer.attachedFileUrls!.length === 1
                      ? answer.attachedFileUrls![0]
                      : answer.attachedFileUrls,
                }
              : v,
          );
        }
      }

      currentTranscript.push({
        id: `${block.id}-${answerIndex}`,
        role: "user",
        type: "text",
        text:
          (answer.attachedFileUrls?.length ?? 0) > 0
            ? `${answer.attachedFileUrls?.join(", ")}\n\n${answer.content}`
            : answer.content,
      });

      if (debug) console.log("[user]", answer.content);

      const parsedReply = safeValidateAndParseInputMessage(inputMessage, {
        block,
        variables: typebot.variables,
        sessionStore,
        skipValidation: true,
      });

      // The answer was valid when given but the published block may have
      // changed since (items, min/max, file types...). Keep the answer and
      // follow the path the runtime recorded.
      if (parsedReply.status === "fail")
        replayProgress.divergences.push({
          reason: "answerParseFailed",
          blockId: block.id,
          blockType: block.type,
          answerBlockId: answer.blockId,
          answerIndex,
          remainingAnswersCount: answers.remainingCount(),
        });

      const replyOutgoingEdge =
        parsedReply.status === "fail"
          ? getVisitedOutgoingEdge(block, {
              edges: typebot.edges,
              nextVisitedEdgeId: visitedEdges.peek(),
            })
          : getReplyOutgoingEdge(parsedReply, {
              block,
              variables: typebot.variables,
              sessionStore,
            });

      if (replyEvent) {
        if (setVariableHistory.peek()?.blockId === block.id) {
          applyVariables(setVariableHistory, typebot);
        }
        const returnEdgeId =
          replyOutgoingEdge?.id ??
          (() => {
            const currentBlockIndex = nextGroup.group.blocks.findIndex(
              (b) => b.id === block.id,
            );
            const nextBlockInGroup = nextGroup.group.blocks.at(
              currentBlockIndex + 1,
            );
            if (!nextBlockInGroup) return;
            const virtualId = createVirtualEdgeId({
              groupId: nextGroup.group.id,
              blockId: nextBlockInGroup.id,
            });
            typebotsQueue[0].typebot.edges.push({
              id: virtualId,
              from: { blockId: block.id },
              to: {
                groupId: nextGroup.group.id,
                blockId: nextBlockInGroup.id,
              },
            });
            return virtualId;
          })();
        const eventNextGroup = getNextGroup(typebot, replyEvent.outgoingEdgeId);
        if (eventNextGroup)
          return executeGroup({
            ...params,
            nextGroup: eventNextGroup,
            returnEdgeId,
          });
      } else {
        if (!replyOutgoingEdge) continue;

        if (replyOutgoingEdge.isOffDefaultPath) visitedEdges.next();
        nextEdgeId = replyOutgoingEdge.id;
      }
    }
    // ──────────────────────────────────────────────────────────── Condition
    else if (block.type === LogicBlockType.CONDITION) {
      const passed = block.items.find(
        (item) =>
          item.content &&
          executeCondition(item.content, {
            variables: typebot.variables,
            sessionStore,
          }),
      );
      if (passed) {
        visitedEdges.next();
        nextEdgeId = passed.outgoingEdgeId;
      }
    }
    if (block.type === LogicBlockType.JUMP) {
      if (!block.options?.groupId) continue;
      const virtualId = createVirtualEdgeId({
        groupId: block.options.groupId,
        blockId: block.options.blockId,
      });
      typebotsQueue[0].typebot.edges.push({
        id: virtualId,
        from: { blockId: block.id },
        to: {
          groupId: block.options.groupId,
          blockId: block.options.blockId,
        },
      });
      const currentBlockIndex = nextGroup.group.blocks.findIndex(
        (b) => b.id === block.id,
      );
      const nextBlockInGroup = nextGroup.group.blocks.at(currentBlockIndex + 1);
      if (nextBlockInGroup) {
        const returnVirtualEdgeId = createVirtualEdgeId({
          groupId: nextGroup.group.id,
          blockId: nextBlockInGroup.id,
        });
        typebotsQueue[0].typebot.edges.push({
          id: returnVirtualEdgeId,
          from: { blockId: block.id },
          to: {
            groupId: nextGroup.group.id,
            blockId: nextBlockInGroup.id,
          },
        });
        nextReturnEdgeId = returnVirtualEdgeId;
      }
      nextEdgeId = virtualId;
    } else if (block.type === LogicBlockType.RETURN && returnEdgeId) {
      nextEdgeId = returnEdgeId;
    } else if (block.type === LogicBlockType.AB_TEST) {
      nextEdgeId = visitedEdges.next();
    }
    // ──────────────────────────────────────────────────────────── Typebot link
    else if (block.type === LogicBlockType.TYPEBOT_LINK) {
      const linksSame =
        block.options &&
        (block.options.typebotId === "current" ||
          block.options.typebotId === typebot.id);
      const linkedGroup = typebot.groups.find(
        (g) => g.id === block.options?.groupId,
      );
      if (!linksSame || !linkedGroup) continue;

      let resumeEdge: Edge | undefined;
      if (!block.outgoingEdgeId) {
        const idx = nextGroup.group.blocks.findIndex((b) => b.id === block.id);
        const nextBlock =
          idx === -1 ? undefined : nextGroup.group.blocks.at(idx + 1);
        if (nextBlock) {
          resumeEdge = {
            id: createId(),
            from: { blockId: "" },
            to: { groupId: nextGroup.group.id, blockId: nextBlock.id },
          };
        }
      }

      // tail‑call into linked group
      return executeGroup({
        typebotsQueue: [
          {
            typebot,
            resumeEdgeId: resumeEdge ? resumeEdge.id : block.outgoingEdgeId,
          },
          {
            typebot: resumeEdge
              ? { ...typebot, edges: typebot.edges.concat([resumeEdge]) }
              : typebot,
          },
        ],
        queues,
        currentTranscript,
        nextGroup: { group: linkedGroup },
        currentBlockId,
        sessionStore,
        replayProgress,
        returnEdgeId,
        debug,
      });
    }

    // ──────────────────────────────────────────────────────────── Recurse
    if (nextEdgeId) {
      const next = getNextGroup(typebot, nextEdgeId);
      if (next) {
        return executeGroup({
          typebotsQueue,
          queues,
          currentTranscript,
          nextGroup: next,
          currentBlockId,
          sessionStore,
          replayProgress,
          returnEdgeId: nextReturnEdgeId,
          debug,
        });
      }
    }
  }

  // ────────────────────────────────────────── handle multi‑typebot queue unwind
  if (
    typebotsQueue.length > 1 &&
    typebotsQueue[0]?.resumeEdgeId &&
    typebotsQueue[1]?.typebot
  ) {
    visitedEdges.next(); // drop first visited edge to stay aligned with queue
    return executeGroup({
      typebotsQueue: typebotsQueue.slice(1),
      queues,
      currentTranscript,
      nextGroup: getNextGroup(
        typebotsQueue[1].typebot,
        typebotsQueue[0].resumeEdgeId,
      ),
      currentBlockId,
      sessionStore,
      replayProgress,
      returnEdgeId,
      debug,
    });
  }

  return currentTranscript;
};

// -----------------------------------------------------------------------------
// 🔄  Misc utilities ────────────────────────────────────────────────────────────
// -----------------------------------------------------------------------------

const applySetVariable = (
  setVar: SetVarSnapshot | undefined,
  typebot: TypebotInSession,
): Variable[] => {
  if (!setVar) return typebot.variables;
  const variable = typebot.variables.find((v) => v.id === setVar.variableId);
  if (!variable) return typebot.variables;
  return typebot.variables.map((v) =>
    v.id === variable.id ? { ...v, value: setVar.value } : v,
  );
};

const convertChatMessageToTranscriptMessage = (
  chatMessage: ContinueChatResponse["messages"][number],
): TranscriptMessage | null => {
  switch (chatMessage.type) {
    case BubbleBlockType.TEXT: {
      if (chatMessage.content.type === "richText") return null;
      return {
        id: chatMessage.id,
        role: "bot",
        type: "text",
        text: chatMessage.content.markdown,
      };
    }
    case BubbleBlockType.IMAGE: {
      if (!chatMessage.content.url) return null;
      return {
        id: chatMessage.id,
        role: "bot",
        type: "image",
        image: chatMessage.content.url,
      };
    }
    case BubbleBlockType.VIDEO: {
      if (!chatMessage.content.url) return null;
      return {
        id: chatMessage.id,
        role: "bot",
        type: "video",
        video: chatMessage.content.url,
      };
    }
    case BubbleBlockType.AUDIO: {
      if (!chatMessage.content.url) return null;
      return {
        id: chatMessage.id,
        role: "bot",
        type: "audio",
        audio: chatMessage.content.url,
      };
    }
    case "custom-embed":
    case BubbleBlockType.EMBED: {
      return null;
    }
  }
};

const applyVariables = (
  setVariableHistory: QueueIterator<SetVarSnapshot>,
  typebot: TypebotInSessionV6 | TypebotInSessionV5,
) => {
  const currentBlockIndex = setVariableHistory.peek()?.blockIndex;
  const updatedVariableIds: string[] = [];
  do {
    const setVarItem = setVariableHistory.next();
    // We simulate the case where the same variable is updated twice on the same block. On runtime the first variable item is matched so we can ignore further items
    if (!setVarItem || updatedVariableIds.includes(setVarItem.variableId))
      continue;
    typebot.variables = applySetVariable(setVarItem, typebot);
    updatedVariableIds.push(setVarItem.variableId);
  } while (
    isDefined(currentBlockIndex) &&
    setVariableHistory.peek()?.blockIndex === currentBlockIndex
  );
};

const getVisitedOutgoingEdge = (
  block: InputBlock,
  {
    edges,
    nextVisitedEdgeId,
  }: { edges: Edge[]; nextVisitedEdgeId: string | undefined },
) => {
  const nextVisitedEdge = edges.find((edge) => edge.id === nextVisitedEdgeId);
  if (
    nextVisitedEdge &&
    nextVisitedEdge.id !== block.outgoingEdgeId &&
    "blockId" in nextVisitedEdge.from &&
    nextVisitedEdge.from.blockId === block.id
  )
    return { id: nextVisitedEdge.id, isOffDefaultPath: true };
  return block.outgoingEdgeId
    ? { id: block.outgoingEdgeId, isOffDefaultPath: false }
    : undefined;
};

// Parsers read the current published block, which may no longer accept a past
// answer and can even throw (e.g. a date format changed since).
const safeValidateAndParseInputMessage = (
  ...args: Parameters<typeof validateAndParseInputMessage>
): ParsedReply => {
  try {
    return validateAndParseInputMessage(...args);
  } catch {
    return { status: "fail" };
  }
};

const isSkippedOptionalFileInput = (
  block: Block,
  nextAnswer: Answer | undefined,
) =>
  block.type === InputBlockType.FILE &&
  !(block.options?.isRequired ?? defaultFileInputOptions.isRequired) &&
  nextAnswer !== undefined &&
  nextAnswer.blockId !== block.id;

// Answers don't store whether they were an audio clip. The runtime saves a clip
// as its upload URL: a web recording under the block's upload folder, a
// WhatsApp audio under the typebot's WhatsApp media route or results folder
// (with no extension when its MIME type has none).
const isAudioClipAnswer = (
  answer: Answer,
  { block, typebotId }: { block: InputBlock; typebotId: string },
) => {
  if (
    block.type !== InputBlockType.TEXT ||
    !block.options?.audioClip?.isEnabled ||
    (answer.attachedFileUrls?.length ?? 0) > 0 ||
    /\s/.test(answer.content)
  )
    return false;
  let pathname: string;
  try {
    pathname = new URL(answer.content).pathname;
  } catch {
    return false;
  }
  const segments = pathname.split("/");
  const typebotsSegmentIndex = segments.findIndex(
    (segment, index) =>
      segment === "typebots" && segments[index + 1] === typebotId,
  );
  if (typebotsSegmentIndex === -1) return false;
  const segmentsAfterTypebot = segments.slice(typebotsSegmentIndex + 2);
  const isWebRecording = pathname.includes(`/blocks/${block.id}/`);
  const isWhatsAppMediaRoute =
    segmentsAfterTypebot[0] === "whatsapp" &&
    segmentsAfterTypebot[1] === "media";
  const isWhatsAppBucketUpload =
    segments[typebotsSegmentIndex - 2] === "workspaces" &&
    segmentsAfterTypebot[0] === "results" &&
    segmentsAfterTypebot.length === 3;
  return isWebRecording || isWhatsAppMediaRoute || isWhatsAppBucketUpload;
};
