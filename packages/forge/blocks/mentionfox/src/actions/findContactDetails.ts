import { createAction, option } from "@typebot.io/forge";
import { isDefined } from "@typebot.io/lib/utils";
import { auth } from "../auth";

export const findContactDetails = createAction({
  auth,
  name: "Find contact details",
  options: option.object({
    name: option.string.meta({
      layout: {
        label: "Person's name",
      },
    }),
    company: option.string.meta({
      layout: {
        label: "Employer",
        helperText: "Optional. Helps with common names.",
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
