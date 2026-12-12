import { createAction, option } from "@typebot.io/forge";
import { isDefined } from "@typebot.io/lib/utils";
import { auth } from "../auth";

export const getRecentResearch = createAction({
  auth,
  name: "Recent research",
  options: option.object({
    limit: option.number.meta({
      layout: {
        label: "Limit",
        helperText: "How many entries.",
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
