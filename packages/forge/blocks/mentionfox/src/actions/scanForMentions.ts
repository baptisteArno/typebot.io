import { createAction, option } from "@typebot.io/forge";
import { isDefined } from "@typebot.io/lib/utils";
import { auth } from "../auth";

export const scanForMentions = createAction({
  auth,
  name: "Scan for mentions",
  options: option.object({
    topic: option.string.meta({
      layout: {
        label: "Topic",
        isRequired: true,
        helperText: "Brand, product, topic or person.",
      },
    }),
    hoursBack: option.number.meta({
      layout: {
        label: "Hours back",
        helperText: "1 to 24.",
      },
    }),
    sources: option.string.meta({
      layout: {
        label: "Sources",
        helperText: "Optional. Only these platforms, separated by commas.",
      },
    }),
    responseMapping: option
      .array(
        option.object({
          fieldName: option.string.meta({
            layout: {
              label: "Answer field",
              placeholder: "result",
              helperText:
                "Use result for the whole answer text, or a top-level field name of the JSON answer.",
            },
          }),
          variableId: option.string.meta({
            layout: {
              inputType: "variableDropdown",
            },
          }),
        }),
      )
      .meta({
        layout: {
          accordion: "Save answer",
        },
      }),
  }),
  getSetVariableIds: ({ responseMapping }) =>
    responseMapping?.map((mapping) => mapping.variableId).filter(isDefined) ??
    [],
});
