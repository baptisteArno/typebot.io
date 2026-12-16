import { createId } from "@typebot.io/lib/createId";
import { parseUnknownErrorSync } from "@typebot.io/lib/parseUnknownError";
import { uploadFileToBucket } from "@typebot.io/lib/s3/uploadFileToBucket";
import { Effect } from "effect";
import * as Socket from "effect/unstable/socket/Socket";
import { defaultOpenAIOptions, type openAIVoices } from "../constants";
import { generateSpeechWithOpenAIRealtime } from "./generateSpeechWithOpenAIRealtime";
import { generateSpeechWithOpenAISpeechApi } from "./generateSpeechWithOpenAISpeechApi";
import { getOpenAIRealtimeSpeechModel } from "./getOpenAIRealtimeSpeechModel";
import { makeOpenAIRealtimeSocket } from "./makeOpenAIRealtimeSocket";
import { OpenAISpeechError } from "./OpenAISpeechError";
import { resolveOpenAIBaseUrl } from "./resolveOpenAIBaseUrl";

export const createOpenAISpeechUrl = Effect.fn("createOpenAISpeechUrl")(
  function* ({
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
    model?: string;
    voice: (typeof openAIVoices)[number];
    input: string;
    instructions?: string;
  }) {
    const effectiveBaseUrl = resolveOpenAIBaseUrl(baseUrl);
    const realtimeModel = getOpenAIRealtimeSpeechModel({
      baseUrl: effectiveBaseUrl,
      model,
    });
    const mp3 = realtimeModel
      ? yield* generateSpeechWithOpenAIRealtime({
          input,
          voice,
          instructions,
        }).pipe(
          Effect.provideServiceEffect(
            Socket.Socket,
            makeOpenAIRealtimeSocket({ apiKey, model: realtimeModel }),
          ),
        )
      : yield* generateSpeechWithOpenAISpeechApi({
          apiKey,
          baseUrl: effectiveBaseUrl,
          apiVersion,
          model: model || defaultOpenAIOptions.speechModelOnCustomBaseUrl,
          voice,
          input,
          instructions,
        });
    return yield* Effect.tryPromise({
      try: () =>
        uploadFileToBucket({
          file: mp3,
          key: `tmp/openai/audio/${createId() + createId()}.mp3`,
          mimeType: "audio/mpeg",
        }),
      catch: (err) =>
        new OpenAISpeechError({
          message: "Couldn't store the generated audio file",
          details: parseUnknownErrorSync({ err }).description,
        }),
    });
  },
  Effect.catchDefect((defect) =>
    Effect.fail(
      new OpenAISpeechError({
        message: "Unexpected error while generating speech",
        details: String(defect),
      }),
    ),
  ),
);
