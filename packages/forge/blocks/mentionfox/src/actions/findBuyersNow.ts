import { createAction, option } from "@typebot.io/forge";
import { isDefined } from "@typebot.io/lib/utils";
import { auth } from "../auth";

export const findBuyersNow = createAction({
  auth,
  name: "Find buyers now",
  options: option.object({
    url: option.string.meta({
      layout: {
        label: "Your website",
        isRequired: true,
        placeholder: "example.com",
        helperText: "The website of the business you sell for.",
      },
    }),
    days: option.number.meta({
      layout: {
        label: "Days back",
        helperText: "30 or 90.",
      },
    }),
    limit: option.number.meta({
      layout: {
        label: "Limit",
        helperText: "How many companies, up to 10.",
      },
    }),
    state: option.string.meta({
      layout: {
        label: "US state",
        placeholder: "CA",
        helperText: "Optional. Two-letter code.",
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
