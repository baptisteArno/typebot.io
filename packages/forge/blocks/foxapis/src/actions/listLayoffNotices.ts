import { createAction, option } from "@typebot.io/forge";
import { isDefined } from "@typebot.io/lib/utils";
import { auth } from "../auth";

export const listLayoffNotices = createAction({
  auth,
  name: "List layoff notices",
  options: option.object({
    company: option.string.meta({
      layout: {
        label: "Company",
      },
    }),
    state: option.string.meta({
      layout: {
        label: "State",
        placeholder: "CA",
        helperText: "Two-letter US state code.",
      },
    }),
    noticesFrom: option.string.meta({
      layout: {
        label: "Notices on or after",
        placeholder: "2026-01-01",
      },
    }),
    noticesTo: option.string.meta({
      layout: {
        label: "Notices on or before",
        placeholder: "2026-12-31",
      },
    }),
    minimumEmployees: option.number.meta({
      layout: {
        label: "Minimum affected employees",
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
