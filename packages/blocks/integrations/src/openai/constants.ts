export const openAITasks = [
  "Create chat completion",
  "Create speech",
  "Create image",
] as const;

export const chatCompletionMessageRoles = [
  "system",
  "user",
  "assistant",
] as const;

export const chatCompletionMessageCustomRoles = [
  "Messages sequence ✨",
  "Dialogue",
] as const;

export const deprecatedRoles = ["Messages sequence ✨"] as const;

export const chatCompletionResponseValues = [
  "Message content",
  "Total tokens",
  "Prompt tokens",
  "Completion tokens",
] as const;

export const defaultOpenAIOptions = {
  baseUrl: "https://api.openai.com/v1",
  task: "Create chat completion",
  model: "gpt-3.5-turbo",
} as const;

export const defaultOpenAIResponseMappingItem = {
  valueToExtract: "Message content",
} as const;

export const realtimeVoices = [
  "alloy",
  "ash",
  "ballad",
  "coral",
  "echo",
  "sage",
  "shimmer",
  "verse",
  "marin",
  "cedar",
] as const;

export const retiredVoices = ["fable", "nova", "onyx"] as const;

export const openAIVoices = [...realtimeVoices, ...retiredVoices] as const;
