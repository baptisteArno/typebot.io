import { blockBaseSchema } from "@typebot.io/blocks-base/schemas";
import { singleVariableOrNumberSchema } from "@typebot.io/variables/schemas";
import { z } from "zod";
import { IntegrationBlockType } from "../constants";
import {
  chatCompletionMessageRoles,
  chatCompletionResponseValues,
  openAITasks,
  openAIVoices,
  upcomingOpenAIVoices,
} from "./constants";

const openAIBaseOptionsSchema = z.object({
  credentialsId: z.string().optional(),
  baseUrl: z.string().optional(),
  apiVersion: z.string().optional(),
});

const initialOptionsSchema = z
  .object({
    task: z.undefined().optional(),
  })
  .merge(openAIBaseOptionsSchema);

export const nativeMessageSchema = z.object({
  id: z.string(),
  role: z.enum(chatCompletionMessageRoles).optional(),
  content: z.string().optional(),
  name: z.string().optional(),
});

const messageSequenceItemSchema = z.object({
  id: z.string(),
  role: z.literal("Messages sequence ✨"),
  content: z
    .object({
      assistantMessagesVariableId: z.string().optional(),
      userMessagesVariableId: z.string().optional(),
    })
    .optional(),
});

const dialogueItemSchema = z.object({
  id: z.string(),
  role: z.literal("Dialogue"),
  dialogueVariableId: z.string().optional(),
  startsBy: z.enum(["user", "assistant"]).optional(),
});

const chatCompletionOptionsSchema = z
  .object({
    task: z.literal(openAITasks[0]),
    model: z.string().optional(),
    messages: z
      .array(
        z.union([
          nativeMessageSchema,
          messageSequenceItemSchema,
          dialogueItemSchema,
        ]),
      )
      .optional(),
    advancedSettings: z
      .object({
        temperature: singleVariableOrNumberSchema.optional(),
      })
      .optional(),
    responseMapping: z
      .array(
        z.object({
          id: z.string(),
          valueToExtract: z.preprocess(
            (val) => (!val ? "Message content" : val),
            z.enum(chatCompletionResponseValues),
          ),
          variableId: z.string().optional(),
        }),
      )
      .optional(),
  })
  .merge(openAIBaseOptionsSchema);
export type ChatCompletionOpenAIOptions = z.infer<
  typeof chatCompletionOptionsSchema
>;

const createImageOptionsSchema = z
  .object({
    task: z.literal(openAITasks[2]),
    prompt: z.string().optional(),
    advancedOptions: z.object({
      size: z.enum(["256x256", "512x512", "1024x1024"]).optional(),
    }),
    responseMapping: z.array(
      z.object({
        id: z.string(),
        valueToExtract: z.enum(["Image URL"]),
        variableId: z.string().optional(),
      }),
    ),
  })
  .merge(openAIBaseOptionsSchema);
export type CreateImageOpenAIOptions = z.infer<typeof createImageOptionsSchema>;

const createSpeechOptionsSchema = openAIBaseOptionsSchema.extend({
  task: z.literal(openAITasks[1]),
  model: z.string().optional(),
  input: z.string().optional(),
  voice: z.enum([...openAIVoices, ...upcomingOpenAIVoices]).optional(),
  saveUrlInVariableId: z.string().optional(),
});
export type CreateSpeechOpenAIOptions = z.infer<
  typeof createSpeechOptionsSchema
>;

export const openAIBlockSchema = blockBaseSchema.merge(
  z.object({
    type: z.enum([IntegrationBlockType.OPEN_AI]),
    options: z
      .discriminatedUnion("task", [
        initialOptionsSchema,
        chatCompletionOptionsSchema,
        createImageOptionsSchema,
        createSpeechOptionsSchema,
      ])
      .optional(),
  }),
);
export type OpenAIBlock = z.infer<typeof openAIBlockSchema>;

//legacy
export const openAICredentialsSchema = z
  .object({
    type: z.literal("openai"),
    data: z.object({
      apiKey: z.string(),
    }),
  })
  .merge(
    z.object({
      id: z.string(),
      createdAt: z.date(),
      workspaceId: z.string(),
      name: z.string(),
      iv: z.string(),
    }),
  );
export type OpenAICredentials = z.infer<typeof openAICredentialsSchema>;
