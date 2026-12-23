import { isOpenAIApiBaseUrl, openAIApiBaseUrl } from "./isOpenAIApiBaseUrl";
import { resolveCredentialsBaseUrl } from "./resolveCredentialsBaseUrl";

// Speech uses OpenAI's Realtime API, which other base URLs don't serve, so a
// block that doesn't name another provider ignores the account's base URL.
export const resolveSpeechBaseUrl = ({
  credentialsBaseUrl,
  blockBaseUrl,
}: Parameters<typeof resolveCredentialsBaseUrl>[0]) =>
  isOpenAIApiBaseUrl(blockBaseUrl)
    ? {
        baseUrl: blockBaseUrl ? openAIApiBaseUrl : undefined,
        error: undefined,
      }
    : resolveCredentialsBaseUrl({ credentialsBaseUrl, blockBaseUrl });
