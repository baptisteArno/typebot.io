import { parseUnknownErrorSync } from "@typebot.io/lib/parseUnknownError";
import { isNotEmpty } from "@typebot.io/lib/utils";
import { Effect } from "effect";
import { createSafeOpenAIClient } from "../handlers/createSafeOpenAIClient";
import { OpenAISpeechError } from "./OpenAISpeechError";

export const generateSpeechWithOpenAISpeechApi = Effect.fn(
  "generateSpeechWithOpenAISpeechApi",
)(function* ({
  apiKey,
  baseUrl,
  apiVersion,
  model,
  voice,
  input,
  instructions,
}: {
  apiKey: string;
  baseUrl?: string;
  apiVersion?: string;
  model: string;
  voice: string;
  input: string;
  instructions?: string;
}) {
  const openai = createSafeOpenAIClient({
    apiKey,
    baseURL: baseUrl,
    defaultHeaders: { "api-key": apiKey },
    defaultQuery: isNotEmpty(apiVersion)
      ? { "api-version": apiVersion }
      : undefined,
  });
  const audio = yield* Effect.tryPromise({
    try: async () => {
      const response = await openai.audio.speech.create({
        model,
        voice,
        input,
        instructions,
      });
      return response.arrayBuffer();
    },
    catch: (err) => {
      const { description, details } = parseUnknownErrorSync({ err });
      return new OpenAISpeechError({
        message: description,
        // A connection error only says why, such as a base URL the SSRF
        // policy blocks, in its cause.
        details:
          err instanceof Error && err.cause instanceof Error
            ? err.cause.message
            : details,
      });
    },
  });
  return Buffer.from(audio);
});
