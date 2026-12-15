import { createAction, option } from "@typebot.io/forge";
import { isDefined } from "@typebot.io/lib/utils";
import { auth } from "../auth";

export const listFormDRaises = createAction({
  auth,
  name: "List Form D raises",
  options: option.object({
    state: option.string.meta({
      layout: {
        label: "State",
        placeholder: "CA",
        helperText: "Two-letter US state code.",
      },
    }),
    industry: option.string.meta({
      layout: {
        label: "Industry",
      },
    }),
    minimumAmount: option.number.meta({
      layout: {
        label: "Minimum amount (USD)",
      },
    }),
    filedFrom: option.string.meta({
      layout: {
        label: "Filed on or after",
        placeholder: "2026-01-01",
      },
    }),
    filedTo: option.string.meta({
      layout: {
        label: "Filed on or before",
        placeholder: "2026-12-31",
      },
    }),
    limit: option.number.meta({
      layout: {
        label: "Limit",
        helperText: "Each returned record is charged.",
        defaultValue: 10,
      },
    }),
    responseMapping: option
      .array(
        option.object({
          fieldName: option.string.meta({
            layout: {
              label: "Record field",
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
