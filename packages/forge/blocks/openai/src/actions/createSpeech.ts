import { createAction, option } from "@typebot.io/forge";
import { auth } from "../auth";
import { baseOptions } from "../baseOptions";
import { openAIVoices, retiredVoices, speechModels } from "../constants";

export const createSpeech = createAction({
  name: "Create speech",
  auth,
  baseOptions,
  options: option.object({
    model: option.string.meta({
      layout: {
        autoCompleteItems: speechModels,
        placeholder: "Select a model",
        helperText:
          "`tts-1`, `tts-1-hd` and `gpt-4o-mini-tts` run as `gpt-realtime-2.1-mini`, since OpenAI shuts them down on January 6, 2027.",
      },
    }),
    input: option.string.meta({
      layout: {
        label: "Input",
        inputType: "textarea",
      },
    }),
    instructions: option.string.meta({
      layout: {
        label: "Instructions",
        inputType: "textarea",
        helperText:
          "How the voice should sound, such as its tone or pace. It doesn't change the words.",
      },
    }),
    voice: option.enum(openAIVoices).meta({
      layout: {
        label: "Voice",
        placeholder: "Select a voice",
        hiddenItems: retiredVoices,
      },
    }),
    saveUrlInVariableId: option.string.meta({
      layout: {
        inputType: "variableDropdown",
        label: "Save URL in variable",
      },
    }),
  }),
  getSetVariableIds: (options) =>
    options.saveUrlInVariableId ? [options.saveUrlInVariableId] : [],
});
