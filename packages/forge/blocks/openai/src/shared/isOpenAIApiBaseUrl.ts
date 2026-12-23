export const openAIApiBaseUrl = "https://api.openai.com/v1";

export const isOpenAIApiBaseUrl = (baseUrl: string | undefined) =>
  !baseUrl ||
  (URL.canParse(baseUrl) &&
    new URL(baseUrl).origin === new URL(openAIApiBaseUrl).origin);
