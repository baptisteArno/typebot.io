import { defaultOpenAIOptions, retiredSpeechModels } from "../constants";

// The Realtime API only serves OpenAI's own origin: a custom base URL, such as
// Azure or an OpenAI-compatible server, keeps the Speech API and its model.
export const getOpenAIRealtimeSpeechModel = ({
  baseUrl,
  model,
}: {
  baseUrl?: string;
  model?: string;
}) => {
  if (!isOpenAIApiBaseUrl(baseUrl)) return;
  if (model?.startsWith("gpt-realtime")) return model;
  if (!model || retiredSpeechModels.includes(model))
    return defaultOpenAIOptions.speechModel;
};

const openAIApiOrigin = "https://api.openai.com";

const isOpenAIApiBaseUrl = (baseUrl?: string) =>
  !baseUrl ||
  (URL.canParse(baseUrl) && new URL(baseUrl).origin === openAIApiOrigin);
