import { describe, expect, it } from "bun:test";
import { BubbleBlockType } from "@typebot.io/blocks-bubbles/constants";
import { InputBlockType } from "@typebot.io/blocks-inputs/constants";
import { LogicBlockType } from "@typebot.io/blocks-logic/constants";
import type { TypebotInSessionV6 } from "@typebot.io/chat-session/schemas";
import { ComparisonOperators } from "@typebot.io/conditions/constants";
import { EventType } from "@typebot.io/events/constants";
import { SessionStore } from "@typebot.io/runtime-session-store";
import { computeResultTranscript } from "./computeResultTranscript";

const buildTypebotWithSessionVarDisplayCondition = (): TypebotInSessionV6 => ({
  version: "6.1",
  id: "typebot-1",
  variables: [
    {
      id: "session-var-id",
      name: "Page Url",
      isSessionVariable: true,
    },
  ],
  events: [
    {
      id: "start-event",
      type: EventType.START,
      graphCoordinates: { x: 0, y: 0 },
      outgoingEdgeId: "edge-start",
    },
  ],
  edges: [
    {
      id: "edge-start",
      from: { eventId: "start-event" },
      to: { groupId: "group-choice" },
    },
    {
      id: "edge-product",
      from: { blockId: "choice-block", itemId: "item-product" },
      to: { groupId: "group-product" },
    },
    {
      id: "edge-other",
      from: { blockId: "choice-block", itemId: "item-other" },
      to: { groupId: "group-other" },
    },
  ],
  groups: [
    {
      id: "group-choice",
      title: "Choice",
      graphCoordinates: { x: 0, y: 0 },
      blocks: [
        {
          id: "choice-block",
          type: InputBlockType.CHOICE,
          items: [
            {
              id: "item-product",
              content: "Show product page",
              outgoingEdgeId: "edge-product",
              displayCondition: {
                isEnabled: true,
                condition: {
                  comparisons: [
                    {
                      id: "cmp-1",
                      variableId: "session-var-id",
                      comparisonOperator: ComparisonOperators.CONTAINS,
                      value: "/product/",
                    },
                  ],
                },
              },
            },
            {
              id: "item-other",
              content: "Other",
              outgoingEdgeId: "edge-other",
            },
          ],
        },
      ],
    },
    {
      id: "group-product",
      title: "Product",
      graphCoordinates: { x: 0, y: 0 },
      blocks: [],
    },
    {
      id: "group-other",
      title: "Other",
      graphCoordinates: { x: 0, y: 0 },
      blocks: [],
    },
  ],
});

const recordedAudioUrl =
  "https://s3.example.com/public/workspaces/workspace-1/typebots/typebot-1/results/result-1/blocks/note-input/rec.webm";

const buildTypebotBranchingOnAudioClip = (): TypebotInSessionV6 => ({
  version: "6.1",
  id: "typebot-1",
  variables: [
    { id: "note-var-id", name: "note" },
    { id: "note-audio-url-var-id", name: "note_audio_url" },
  ],
  events: [
    {
      id: "start-event",
      type: EventType.START,
      graphCoordinates: { x: 0, y: 0 },
      outgoingEdgeId: "edge-start",
    },
  ],
  edges: [
    {
      id: "edge-start",
      from: { eventId: "start-event" },
      to: { groupId: "group-note" },
    },
    {
      id: "edge-voice-note",
      from: { blockId: "has-audio-condition", itemId: "has-audio-item" },
      to: { groupId: "group-voice-note" },
    },
    {
      id: "edge-typed-note",
      from: { blockId: "has-audio-condition" },
      to: { groupId: "group-typed-note" },
    },
  ],
  groups: [
    {
      id: "group-note",
      title: "Note",
      graphCoordinates: { x: 0, y: 0 },
      blocks: [
        {
          id: "note-input",
          type: InputBlockType.TEXT,
          options: {
            variableId: "note-var-id",
            audioClip: {
              isEnabled: true,
              saveVariableId: "note-audio-url-var-id",
            },
          },
        },
        {
          id: "has-audio-condition",
          type: LogicBlockType.CONDITION,
          outgoingEdgeId: "edge-typed-note",
          items: [
            {
              id: "has-audio-item",
              outgoingEdgeId: "edge-voice-note",
              content: {
                comparisons: [
                  {
                    id: "has-audio-comparison",
                    variableId: "note-audio-url-var-id",
                    comparisonOperator: ComparisonOperators.IS_SET,
                  },
                ],
              },
            },
          ],
        },
      ],
    },
    {
      id: "group-voice-note",
      title: "Voice note",
      graphCoordinates: { x: 0, y: 0 },
      blocks: [
        {
          id: "voice-note-comment-input",
          type: InputBlockType.TEXT,
        },
      ],
    },
    {
      id: "group-typed-note",
      title: "Typed note",
      graphCoordinates: { x: 0, y: 0 },
      blocks: [
        {
          id: "typed-note-confirmation-input",
          type: InputBlockType.CHOICE,
          items: [
            { id: "confirm-item", content: "Confirm" },
            { id: "edit-item", content: "Edit" },
          ],
        },
      ],
    },
  ],
});

const buildSingleGroupTypebot = (
  blocks: TypebotInSessionV6["groups"][number]["blocks"],
): TypebotInSessionV6 => ({
  version: "6.1",
  id: "typebot-1",
  variables: [],
  events: [
    {
      id: "start-event",
      type: EventType.START,
      graphCoordinates: { x: 0, y: 0 },
      outgoingEdgeId: "edge-start",
    },
  ],
  edges: [
    {
      id: "edge-start",
      from: { eventId: "start-event" },
      to: { groupId: "group-main" },
    },
  ],
  groups: [
    {
      id: "group-main",
      title: "Main",
      graphCoordinates: { x: 0, y: 0 },
      blocks,
    },
  ],
});

const buildTypebotEndingOnReply = () => {
  const typebot = buildSingleGroupTypebot([
    { id: "input", type: InputBlockType.TEXT },
  ]);
  typebot.variables = [{ id: "reply", name: "Reply" }];
  typebot.events.push({
    id: "on-reply",
    type: EventType.REPLY,
    graphCoordinates: { x: 0, y: 0 },
    options: { contentVariableId: "reply" },
    outgoingEdgeId: "edge-reply",
  });
  typebot.edges.push({
    id: "edge-reply",
    from: { eventId: "on-reply" },
    to: { groupId: "group-end" },
  });
  typebot.groups.push({
    id: "group-end",
    title: "End",
    graphCoordinates: { x: 0, y: 0 },
    blocks: [
      {
        id: "end",
        type: BubbleBlockType.TEXT,
        content: {
          richText: [{ type: "p", children: [{ text: "Goodbye" }] }],
        },
      },
    ],
  });
  return typebot;
};

describe("computeResultTranscript", () => {
  it("replays only the marked reply when the first input also has a prefill", () => {
    const { transcript, divergences } = computeResultTranscript({
      typebot: buildTypebotEndingOnReply(),
      answers: [],
      setVariableHistory: [
        {
          blockIndex: 0,
          variableId: "reply",
          blockId: "input",
          value: "private prefill",
        },
        {
          blockIndex: -1,
          variableId: "reply",
          blockId: "input",
          value: "cancel",
        },
      ],
      visitedEdges: [],
      sessionStore: new SessionStore(),
    });
    expect(transcript).toEqual([
      { id: "input-0", role: "user", type: "text", text: "cancel" },
      { id: "end", role: "bot", type: "text", text: "Goodbye" },
    ]);
    expect(divergences).toEqual([]);
  });

  it.each([
    { blockIndex: null, variableId: "reply", blockId: "input" },
    { blockIndex: 0, variableId: "reply", blockId: "input" },
    { blockIndex: -1, variableId: "other", blockId: "input" },
    { blockIndex: -1, variableId: "reply", blockId: "other" },
  ])("does not turn unrelated or legacy history into a reply (%o)", (item) => {
    expect(
      computeResultTranscript({
        typebot: buildTypebotEndingOnReply(),
        answers: [],
        setVariableHistory: [{ ...item, value: "private prefill" }],
        visitedEdges: [],
        sessionStore: new SessionStore(),
      }),
    ).toEqual({ transcript: [], divergences: [] });
  });

  it("does not throw when a chosen item's displayCondition relies on an unset session variable", () => {
    const typebot = buildTypebotWithSessionVarDisplayCondition();
    const sessionStore = new SessionStore();

    const { transcript, divergences } = computeResultTranscript({
      typebot,
      answers: [{ blockId: "choice-block", content: "Show product page" }],
      setVariableHistory: [],
      visitedEdges: ["edge-start", "edge-product"],
      sessionStore,
    });

    expect(transcript).toEqual([
      {
        id: "choice-block-0",
        role: "user",
        type: "text",
        text: "Show product page",
      },
    ]);
    expect(divergences).toEqual([]);
  });

  it("ignores an answer for a removed input block", () => {
    const { transcript, divergences } = computeResultTranscript({
      typebot: buildTypebotWithSessionVarDisplayCondition(),
      answers: [
        { blockId: "removed-block", content: "Removed answer" },
        { blockId: "choice-block", content: "Show product page" },
      ],
      setVariableHistory: [],
      visitedEdges: ["edge-start", "edge-product"],
      sessionStore: new SessionStore(),
    });

    expect(transcript).toEqual([
      {
        id: "choice-block-0",
        role: "user",
        type: "text",
        text: "Show product page",
      },
    ]);
    expect(divergences).toEqual([]);
  });

  it("ignores multiple answers for removed input blocks", () => {
    const { transcript, divergences } = computeResultTranscript({
      typebot: buildTypebotWithSessionVarDisplayCondition(),
      answers: [
        { blockId: "first-removed-block", content: "First removed answer" },
        { blockId: "second-removed-block", content: "Second removed answer" },
        { blockId: "choice-block", content: "Show product page" },
      ],
      setVariableHistory: [],
      visitedEdges: ["edge-start", "edge-product"],
      sessionStore: new SessionStore(),
    });

    expect(transcript).toEqual([
      {
        id: "choice-block-0",
        role: "user",
        type: "text",
        text: "Show product page",
      },
    ]);
    expect(divergences).toEqual([]);
  });

  it("replays a voice reply on an audio clip input like the runtime did", () => {
    const { transcript, divergences } = computeResultTranscript({
      typebot: buildTypebotBranchingOnAudioClip(),
      answers: [
        { blockId: "note-input", content: recordedAudioUrl },
        { blockId: "voice-note-comment-input", content: "Synthetic comment" },
      ],
      setVariableHistory: [],
      visitedEdges: ["edge-voice-note"],
      sessionStore: new SessionStore(),
    });

    expect(transcript).toEqual([
      {
        id: "note-input-0",
        role: "user",
        type: "text",
        text: recordedAudioUrl,
      },
      {
        id: "voice-note-comment-input-1",
        role: "user",
        type: "text",
        text: "Synthetic comment",
      },
    ]);
    expect(divergences).toEqual([]);
  });

  it.each([
    "http://localhost:3000/api/typebots/typebot-1/whatsapp/media/media-id.ogg",
    "https://s3.example.com/workspaces/workspace-1/typebots/typebot-1/results/result-1/media-id",
  ])("replays a WhatsApp voice reply stored as %s", (whatsAppAudioUrl) => {
    const { transcript, divergences } = computeResultTranscript({
      typebot: buildTypebotBranchingOnAudioClip(),
      answers: [
        { blockId: "note-input", content: whatsAppAudioUrl },
        { blockId: "voice-note-comment-input", content: "Synthetic comment" },
      ],
      setVariableHistory: [],
      visitedEdges: ["edge-voice-note"],
      sessionStore: new SessionStore(),
    });

    expect(transcript.map((message) => message.id)).toEqual([
      "note-input-0",
      "voice-note-comment-input-1",
    ]);
    expect(divergences).toEqual([]);
  });

  it("replays a typed reply on an audio clip input on the default path", () => {
    const { transcript, divergences } = computeResultTranscript({
      typebot: buildTypebotBranchingOnAudioClip(),
      answers: [
        { blockId: "note-input", content: "Synthetic typed note" },
        { blockId: "typed-note-confirmation-input", content: "Confirm" },
      ],
      setVariableHistory: [],
      visitedEdges: [],
      sessionStore: new SessionStore(),
    });

    expect(transcript).toEqual([
      {
        id: "note-input-0",
        role: "user",
        type: "text",
        text: "Synthetic typed note",
      },
      {
        id: "typed-note-confirmation-input-1",
        role: "user",
        type: "text",
        text: "Confirm",
      },
    ]);
    expect(divergences).toEqual([]);
  });

  it.each([
    "https://app.example.com/typebots/typebot-1/edit",
    "https://app.example.com/api/v1/typebots/typebot-1/results/result-1/transcript",
  ])("treats a typed URL on an audio clip input as text: %s", (typedUrl) => {
    const { transcript, divergences } = computeResultTranscript({
      typebot: buildTypebotBranchingOnAudioClip(),
      answers: [
        {
          blockId: "note-input",
          content: typedUrl,
        },
        { blockId: "typed-note-confirmation-input", content: "Confirm" },
      ],
      setVariableHistory: [],
      visitedEdges: [],
      sessionStore: new SessionStore(),
    });

    expect(transcript.map((message) => message.id)).toEqual([
      "note-input-0",
      "typed-note-confirmation-input-1",
    ]);
    expect(divergences).toEqual([]);
  });

  it("returns a partial transcript when the replay reaches a block that does not own the next answer", () => {
    const typebot = buildTypebotBranchingOnAudioClip();
    const noteInput = typebot.groups[0]?.blocks[0];
    if (noteInput?.type !== InputBlockType.TEXT)
      throw new Error("Expected the note input block");
    noteInput.options = { variableId: "note-var-id" };

    const { transcript, divergences } = computeResultTranscript({
      typebot,
      answers: [
        { blockId: "note-input", content: recordedAudioUrl },
        { blockId: "voice-note-comment-input", content: "Synthetic comment" },
      ],
      setVariableHistory: [],
      visitedEdges: ["edge-voice-note"],
      sessionStore: new SessionStore(),
    });

    expect(transcript).toEqual([
      {
        id: "note-input-0",
        role: "user",
        type: "text",
        text: recordedAudioUrl,
      },
    ]);
    expect(divergences).toEqual([
      {
        reason: "answerBlockMismatch",
        blockId: "typed-note-confirmation-input",
        blockType: InputBlockType.CHOICE,
        answerBlockId: "voice-note-comment-input",
        answerIndex: 1,
        remainingAnswersCount: 1,
      },
    ]);
    expect(JSON.stringify(divergences)).not.toContain("Synthetic comment");
  });

  it("keeps an answer that no longer parses and follows the recorded edge", () => {
    const typebot = buildTypebotWithSessionVarDisplayCondition();
    const { transcript, divergences } = computeResultTranscript({
      typebot: {
        ...typebot,
        groups: typebot.groups.map((group) =>
          group.id === "group-other"
            ? {
                ...group,
                blocks: [{ id: "other-input", type: InputBlockType.TEXT }],
              }
            : group,
        ),
      },
      answers: [
        { blockId: "choice-block", content: "Removed option" },
        { blockId: "other-input", content: "Synthetic follow-up" },
      ],
      setVariableHistory: [],
      visitedEdges: ["edge-other"],
      sessionStore: new SessionStore(),
    });

    expect(transcript.map((message) => message.id)).toEqual([
      "choice-block-0",
      "other-input-1",
    ]);
    expect(divergences).toEqual([
      {
        reason: "answerParseFailed",
        blockId: "choice-block",
        blockType: InputBlockType.CHOICE,
        answerBlockId: "choice-block",
        answerIndex: 0,
        remainingAnswersCount: 1,
      },
    ]);
  });

  it("stops the replay inside a linked group instead of resuming the parent flow", () => {
    const { transcript, divergences } = computeResultTranscript({
      typebot: {
        version: "6.1",
        id: "typebot-1",
        variables: [],
        events: [
          {
            id: "start-event",
            type: EventType.START,
            graphCoordinates: { x: 0, y: 0 },
            outgoingEdgeId: "edge-start",
          },
        ],
        edges: [
          {
            id: "edge-start",
            from: { eventId: "start-event" },
            to: { groupId: "group-main" },
          },
        ],
        groups: [
          {
            id: "group-main",
            title: "Main",
            graphCoordinates: { x: 0, y: 0 },
            blocks: [
              {
                id: "link-block",
                type: LogicBlockType.TYPEBOT_LINK,
                options: { typebotId: "current", groupId: "group-linked" },
              },
              { id: "after-link-input", type: InputBlockType.TEXT },
            ],
          },
          {
            id: "group-linked",
            title: "Linked",
            graphCoordinates: { x: 0, y: 0 },
            blocks: [{ id: "linked-input", type: InputBlockType.TEXT }],
          },
        ],
      },
      answers: [{ blockId: "after-link-input", content: "Synthetic answer" }],
      setVariableHistory: [],
      visitedEdges: [],
      sessionStore: new SessionStore(),
    });

    expect(transcript).toEqual([]);
    expect(divergences.map((divergence) => divergence.reason)).toEqual([
      "answerBlockMismatch",
    ]);
  });

  it("keeps an answer whose parser now throws", () => {
    const { transcript, divergences } = computeResultTranscript({
      typebot: buildSingleGroupTypebot([
        {
          id: "date-input",
          type: InputBlockType.DATE,
          options: { format: "yyyy-MM-dd n" },
        },
      ]),
      answers: [{ blockId: "date-input", content: "2026-01-01" }],
      setVariableHistory: [],
      visitedEdges: [],
      sessionStore: new SessionStore(),
    });

    expect(transcript.map((message) => message.id)).toEqual(["date-input-0"]);
    expect(divergences.map((divergence) => divergence.reason)).toEqual([
      "answerParseFailed",
    ]);
  });

  it("moves past a skipped optional file input", () => {
    const { transcript, divergences } = computeResultTranscript({
      typebot: buildSingleGroupTypebot([
        {
          id: "file-input",
          type: InputBlockType.FILE,
          options: { isRequired: false },
        },
        { id: "text-input", type: InputBlockType.TEXT },
      ]),
      answers: [{ blockId: "text-input", content: "Synthetic answer" }],
      setVariableHistory: [],
      visitedEdges: [],
      sessionStore: new SessionStore(),
    });

    expect(transcript.map((message) => message.id)).toEqual(["text-input-0"]);
    expect(divergences).toEqual([]);
  });

  it("reports answers the replay never reached", () => {
    const typebot = buildTypebotWithSessionVarDisplayCondition();
    const { transcript, divergences } = computeResultTranscript({
      typebot: {
        ...typebot,
        groups: typebot.groups.concat({
          id: "group-disconnected",
          title: "Disconnected",
          graphCoordinates: { x: 0, y: 0 },
          blocks: [{ id: "disconnected-input", type: InputBlockType.TEXT }],
        }),
      },
      answers: [
        { blockId: "choice-block", content: "Other" },
        { blockId: "disconnected-input", content: "Synthetic answer" },
      ],
      setVariableHistory: [],
      visitedEdges: ["edge-other"],
      sessionStore: new SessionStore(),
    });

    expect(transcript.map((message) => message.id)).toEqual(["choice-block-0"]);
    expect(divergences).toEqual([
      {
        reason: "answersNotReplayed",
        answerBlockId: "disconnected-input",
        answerIndex: 1,
        remainingAnswersCount: 1,
      },
    ]);
  });

  it("stops a loop that never reaches an input", () => {
    const { transcript, divergences } = computeResultTranscript({
      typebot: buildSingleGroupTypebot([
        {
          id: "jump-block",
          type: LogicBlockType.JUMP,
          options: { groupId: "group-main" },
        },
      ]),
      answers: [{ blockId: "unreached-input", content: "Synthetic answer" }],
      setVariableHistory: [],
      visitedEdges: [],
      sessionStore: new SessionStore(),
    });

    expect(transcript).toEqual([]);
    expect(divergences.map((divergence) => divergence.reason)).toEqual([
      "replayAborted",
    ]);
  });

  it("reports answers when the published flow has no start edge", () => {
    const typebot = buildSingleGroupTypebot([
      { id: "text-input", type: InputBlockType.TEXT },
    ]);
    const { transcript, divergences } = computeResultTranscript({
      typebot: { ...typebot, edges: [] },
      answers: [{ blockId: "text-input", content: "Synthetic answer" }],
      setVariableHistory: [],
      visitedEdges: [],
      sessionStore: new SessionStore(),
    });

    expect(transcript).toEqual([]);
    expect(divergences).toEqual([
      {
        reason: "answersNotReplayed",
        answerBlockId: "text-input",
        answerIndex: 0,
        remainingAnswersCount: 1,
      },
    ]);
  });

  it("leaves out a text bubble whose only variable is empty and follows its edge", () => {
    const typebot = buildSingleGroupTypebot([
      {
        id: "assistant-message-bubble",
        type: BubbleBlockType.TEXT,
        content: {
          richText: [{ type: "p", children: [{ text: "{{Réponse}}" }] }],
        },
        outgoingEdgeId: "edge-next-question",
      },
    ]);
    const { transcript, divergences } = computeResultTranscript({
      typebot: {
        ...typebot,
        variables: [{ id: "assistant-message", name: "Réponse" }],
        edges: typebot.edges.concat({
          id: "edge-next-question",
          from: { blockId: "assistant-message-bubble" },
          to: { groupId: "group-next-question" },
        }),
        groups: typebot.groups.concat({
          id: "group-next-question",
          title: "Next question",
          graphCoordinates: { x: 0, y: 0 },
          blocks: [
            {
              id: "next-question",
              type: BubbleBlockType.TEXT,
              content: {
                richText: [
                  { type: "p", children: [{ text: "Autre chose ?" }] },
                ],
              },
            },
          ],
        }),
      },
      answers: [],
      setVariableHistory: [],
      visitedEdges: [],
      sessionStore: new SessionStore(),
    });

    expect(transcript).toEqual([
      { id: "next-question", role: "bot", type: "text", text: "Autre chose ?" },
    ]);
    expect(divergences).toEqual([]);
  });
});
