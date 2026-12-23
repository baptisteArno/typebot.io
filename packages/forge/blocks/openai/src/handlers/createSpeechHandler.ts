import { createActionHandler } from "@typebot.io/forge";
import { Effect, Result } from "effect";
import { createSpeech } from "../actions/createSpeech";
import { createOpenAISpeechUrl } from "../shared/createOpenAISpeechUrl";
import { resolveSpeechBaseUrl } from "../shared/resolveSpeechBaseUrl";

export const createSpeechHandler = createActionHandler(createSpeech, {
  server: async ({
    credentials: { apiKey, baseUrl: credentialsBaseUrl },
    options,
    variables,
    logs,
    uploadTemporaryFile,
  }) => {
    const { saveUrlInVariableId } = options;
    if (!saveUrlInVariableId)
      return logs.add("Create speech save variable is empty");
    const clearSavedUrl = () =>
      variables.set([{ id: saveUrlInVariableId, value: null }]);
    if (!apiKey) {
      clearSavedUrl();
      return logs.add("No API key provided");
    }
    if (!options.input) {
      clearSavedUrl();
      return logs.add("Create speech input is empty");
    }
    if (!options.voice) {
      clearSavedUrl();
      return logs.add("Create speech voice is empty");
    }
    const { baseUrl, error } = resolveSpeechBaseUrl({
      credentialsBaseUrl,
      blockBaseUrl: options.baseUrl,
    });
    if (error) {
      clearSavedUrl();
      return logs.add(error);
    }

    const speechUrlResult = await Effect.runPromise(
      createOpenAISpeechUrl({
        uploadTemporaryFile,
        apiKey,
        baseUrl,
        apiVersion: options.apiVersion,
        model: options.model,
        voice: options.voice,
        input: options.input,
        instructions: options.instructions,
      }).pipe(Effect.result),
    );

    if (Result.isFailure(speechUrlResult)) {
      clearSavedUrl();
      return logs.add({
        status: "error",
        context: "While generating speech",
        description: speechUrlResult.failure.message,
        details: speechUrlResult.failure.details,
      });
    }
    variables.set([
      { id: saveUrlInVariableId, value: speechUrlResult.success },
    ]);
  },
});
