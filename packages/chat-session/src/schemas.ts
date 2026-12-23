import { isInputBlock } from "@typebot.io/blocks-core/helpers";
import { inputMessageSchema } from "@typebot.io/chat-api/schemas";
import type { Prisma } from "@typebot.io/prisma/types";
import {
  answerInSessionStateSchemaV2,
  answerSchema,
} from "@typebot.io/results/schemas/answers";
import {
  settingsSchema,
  systemMessagesSchema,
} from "@typebot.io/settings/schemas";
import { dynamicThemeSchema } from "@typebot.io/theme/schemas";
import { preprocessTypebot } from "@typebot.io/typebot/preprocessTypebot";
import {
  publicTypebotSchemaV5,
  publicTypebotSchemaV6,
} from "@typebot.io/typebot/schemas/publicTypebot";
import {
  setVariableHistoryItemSchema,
  variableWithValueSchema,
} from "@typebot.io/variables/schemas";
import { z } from "zod";

const typebotInSessionStatePick = {
  version: true,
  id: true,
  groups: true,
  events: true,
  edges: true,
  variables: true,
} as const;
const typebotInSessionExtension = {
  systemMessages: systemMessagesSchema
    .pick({
      invalidMessage: true,
      whatsAppPictureChoiceSelectLabel: true,
    })
    .optional(),
};

const typebotV5InSessionStateSchema = publicTypebotSchemaV5
  .pick(typebotInSessionStatePick)
  .extend(typebotInSessionExtension);
export type TypebotInSessionV5 = z.infer<typeof typebotV5InSessionStateSchema>;

const typebotV6InSessionStateSchema = publicTypebotSchemaV6
  .pick(typebotInSessionStatePick)
  .extend(typebotInSessionExtension);
export type TypebotInSessionV6 = z.infer<typeof typebotV6InSessionStateSchema>;

export const typebotInSessionStateSchema = z.preprocess(
  preprocessTypebot,
  z.discriminatedUnion("version", [
    typebotV6InSessionStateSchema,
    typebotV5InSessionStateSchema,
  ]),
);
export type TypebotInSession = TypebotInSessionV6 | TypebotInSessionV5;

const sessionStateSchemaV1 = z.object({
  version: z.undefined().optional(),
  typebot: typebotInSessionStateSchema,
  dynamicTheme: dynamicThemeSchema.optional(),
  linkedTypebots: z.object({
    typebots: z.array(typebotInSessionStateSchema),
    queue: z.array(z.object({ edgeId: z.string(), typebotId: z.string() })),
  }),
  currentTypebotId: z.string(),
  result: z.object({
    variables: z.array(variableWithValueSchema),
    answers: z.array(answerSchema),
    id: z.string().optional(),
  }),
  currentBlock: z
    .object({
      blockId: z.string(),
    })
    .optional(),
  isStreamEnabled: z.boolean().optional(),
});

const sessionStateSchemaV2 = z.object({
  version: z.literal("2"),
  typebotsQueue: z.array(
    z.object({
      queuedEdgeIds: z.array(z.string()).optional(),
      isMergingWithParent: z.boolean().optional(),
      resultId: z.string().optional(),
      answers: z.array(answerInSessionStateSchemaV2),
      typebot: typebotInSessionStateSchema,
    }),
  ),
  dynamicTheme: dynamicThemeSchema.optional(),
  currentBlock: z
    .object({
      blockId: z.string(),
    })
    .optional(),
  isStreamEnabled: z.boolean().optional(),
  whatsApp: z
    .object({
      referral: z
        .object({
          sourceId: z.string().optional(),
          ctwaClickId: z.string().optional(),
        })
        .optional(),
      contact: z.object({
        name: z.string(),
        phoneNumber: z.string(),
      }),
    })
    .optional(),
  expiryTimeout: z
    .number()
    .min(1)
    .optional()
    .describe("Expiry timeout in milliseconds"),
  typingEmulation: settingsSchema.shape.typingEmulation.optional(),
  currentVisitedEdgeIndex: z.number().optional(),
  progressMetadata: z
    .object({
      totalAnswers: z.number(),
    })
    .optional(),
  returnMark: z
    .object({
      status: z.enum(["pending", "called"]).default("pending"),
      blockId: z.string(),
      autoResumeMessage: inputMessageSchema.optional(),
    })
    .optional()
    .describe("Used by a potential future Return block"),
});

const sessionStateSchemaV3 = sessionStateSchemaV2
  .omit({ currentBlock: true })
  .extend({
    version: z.literal("3"),
    currentBlockId: z.string().optional(),
    webhookRoom: z.string().optional(),
    pendingWebhook: z
      .object({
        room: z.string(),
        blockId: z.string(),
        nonce: z.string(),
        expiresAt: z.number(),
      })
      .optional(),
    pendingPayment: z
      .object({
        blockId: z.string(),
        amount: z.number(),
        currency: z.string(),
        possiblePaymentIntentIds: z
          .array(z.string())
          .describe("Several only when an earlier version displayed the form"),
        typebotsQueueLength: z
          .number()
          .describe("Tells which bot of the queue waits for the payment"),
        isConfirmed: z
          .literal(true)
          .optional()
          .describe("A reply already used this payment"),
      })
      .optional(),
    allowedOrigins: z.array(z.string()).optional(),
    setVariableIdsForHistory: z.array(z.string()).optional(),
    currentSetVariableHistoryIndex: z.number().optional(),
    workspaceId: z.string(),
    previewUserId: z.string().optional(),
    isTemplatePreview: z.literal(true).optional(),
    previewMetadata: z
      .object({
        answers: z.array(answerSchema).optional(),
        visitedEdges: z.array(z.string()).optional(),
        setVariableHistory: z
          .array(
            setVariableHistoryItemSchema.pick({
              blockId: true,
              variableId: true,
              value: true,
              blockIndex: true,
            }),
          )
          .optional(),
      })
      .optional(),
    publicTypebotId: z.string().optional(),
  });

export type SessionState = z.infer<typeof sessionStateSchemaV3>;

export const sessionStateSchema = z
  .discriminatedUnion("version", [
    sessionStateSchemaV1,
    sessionStateSchemaV2,
    sessionStateSchemaV3,
  ])
  .transform((state): SessionState => {
    if (state.version === "3") return state;
    let migratedState: any = state;
    if (!state.version) migratedState = migrateFromV1ToV2(state);
    return migrateFromV2ToV3(migratedState);
  }) as z.ZodType<SessionState>;

const migrateFromV1ToV2 = (
  state: z.infer<typeof sessionStateSchemaV1>,
): z.infer<typeof sessionStateSchemaV2> => ({
  version: "2",
  typebotsQueue: [
    {
      typebot: state.typebot,
      resultId: state.result.id,
      answers: state.result.answers.map((answer) => {
        let answerVariableId: string | undefined;
        state.typebot.groups.forEach((group) => {
          group.blocks.forEach((block) => {
            if (isInputBlock(block) && block.id === answer.blockId) {
              answerVariableId = block.options?.variableId;
            }
          });
        });
        return {
          key:
            (answerVariableId
              ? state.typebot.variables.find(
                  (variable) => variable.id === answerVariableId,
                )?.name
              : state.typebot.groups.find((group) =>
                  group.blocks.find((block) => block.id === answer.blockId),
                )?.title) ?? "",
          value: answer.content,
        };
      }),
      isMergingWithParent: true,
      queuedEdgeIds:
        state.linkedTypebots.queue.length > 0
          ? [state.linkedTypebots.queue[0]?.edgeId]
          : undefined,
    },
    ...state.linkedTypebots.typebots.map(
      (typebot, index) =>
        ({
          typebot,
          resultId: state.result.id,
          answers: state.result.answers.map((answer) => {
            let answerVariableId: string | undefined;
            typebot.groups.forEach((group) => {
              group.blocks.forEach((block) => {
                if (isInputBlock(block) && block.id === answer.blockId) {
                  answerVariableId = block.options?.variableId;
                }
              });
            });
            return {
              key:
                (answerVariableId
                  ? state.typebot.variables.find(
                      (variable) => variable.id === answerVariableId,
                    )?.name
                  : state.typebot.groups.find((group) =>
                      group.blocks.find((block) => block.id === answer.blockId),
                    )?.title) ?? "",
              value: answer.content,
            };
          }),
          queuedEdgeIds: state.linkedTypebots.queue.at(index + 1)
            ? [state.linkedTypebots.queue.at(index + 1)!.edgeId]
            : undefined,
        }) satisfies SessionState["typebotsQueue"][number],
    ),
  ],
  dynamicTheme: state.dynamicTheme,
  currentBlock: state.currentBlock,
  isStreamEnabled: state.isStreamEnabled,
});

const migrateFromV2ToV3 = (
  state: z.infer<typeof sessionStateSchemaV2>,
): z.infer<typeof sessionStateSchemaV3> => ({
  ...state,
  version: "3",
  currentBlockId: state.currentBlock?.blockId,
  workspaceId: "",
});

const chatSessionSchema = z.object({
  id: z.string(),
  createdAt: z.date(),
  updatedAt: z.date(),
  state: sessionStateSchema,
  isReplying: z
    .boolean()
    .nullable()
    .describe(
      "Used in WhatsApp runtime to avoid concurrent replies from the bot",
    ),
}) satisfies z.ZodType<Prisma.ChatSession>;
export type ChatSession = z.infer<typeof chatSessionSchema>;
