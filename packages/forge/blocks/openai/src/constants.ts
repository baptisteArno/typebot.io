export const speechModels = ["gpt-realtime-2.1-mini"];

// OpenAI shuts these down on January 6, 2027, so speech requests to OpenAI
// that name one of them use gpt-realtime-2.1-mini instead.
export const retiredSpeechModels = [
  "tts-1",
  "tts-1-hd",
  "gpt-4o-mini-tts",
  "gpt-4o-mini-tts-2025-03-20",
  "gpt-4o-mini-tts-2025-12-15",
];

export const transcriptionModels = [
  "gpt-transcribe",
  "gpt-4o-transcribe",
  "gpt-4o-mini-transcribe",
  "gpt-4o-transcribe-diarize",
  "whisper-1",
];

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

export const models = [
  "gpt-6-astra",
  "gpt-6.1-sol",
  "gpt-6.1-terra",
  "gpt-6-luna",
  "gpt-6-sol",
  "gpt-5.6-sol",
  "gpt-5.6-terra",
  "gpt-5.6-luna",
  "gpt-5.5",
  "gpt-5.5-pro",
  "gpt-5.4",
  "gpt-5.4-pro",
  "gpt-5.4-mini",
  "gpt-5.4-nano",
  "gpt-5.2",
  "gpt-5.2-pro",
  "gpt-5",
  "gpt-5-mini",
  "gpt-5-nano",
  "gpt-4.1",
  "gpt-4.1-mini",
  "gpt-4o",
  "gpt-4o-mini",
  "o3",
];

// Pro models only support the Responses API, and GPT-6 models need it for tool calling.
export const chatCompletionModels = models.filter(
  (model) => !model.startsWith("gpt-6") && !model.endsWith("-pro"),
);

export const modelsWithImageUrlSupport = [
  "gpt-6*",
  "gpt-5*",
  "gpt-4-turbo*",
  "gpt-4o*",
  "gpt-4*vision-preview",
];

export const excludedModelsFromImageUrlSupport = ["gpt-4-turbo-preview"];

export const defaultOpenAIOptions = {
  model: "gpt-4o-mini",
  speechModel: "gpt-realtime-2.1-mini",
  // What OpenAI-compatible speech servers behind a custom base URL received
  // before the Realtime migration.
  speechModelOnCustomBaseUrl: "tts-1",
} as const;

export const maxToolCalls = 10;
