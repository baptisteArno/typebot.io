import { createAction, option } from "@typebot.io/forge";
import { isDefined } from "@typebot.io/lib/utils";
import { auth } from "../auth";

export const sourceCheck = createAction({
  auth,
  name: "Source Check",
  options: option.object({
    input: option.string.meta({
      layout: {
        label: "Pitch, name or link",
        isRequired: true,
        helperText: "The pitch, name or link to check against official lists.",
      },
    }),
    name: option.string.meta({
      layout: {
        label: "Their name",
        helperText: "Optional.",
      },
    }),
    title: option.string.meta({
      layout: {
        label: "Title they claim",
        helperText: "Optional.",
      },
    }),
    employer: option.string.meta({
      layout: {
        label: "Employer they claim",
        helperText: "Optional.",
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
