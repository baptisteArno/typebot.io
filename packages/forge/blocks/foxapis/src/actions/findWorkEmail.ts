import { createAction, option } from "@typebot.io/forge";
import { isDefined } from "@typebot.io/lib/utils";
import { auth } from "../auth";

export const findWorkEmail = createAction({
  auth,
  name: "Find work email",
  options: option.object({
    website: option.string.meta({
      layout: {
        label: "Company website",
        isRequired: true,
        placeholder: "example.com",
      },
    }),
    personName: option.string.meta({
      layout: {
        label: "Person's full name",
        helperText: "Optional. Charged only when an email is found.",
      },
    }),
    responseMapping: option
      .array(
        option.object({
          fieldName: option.string.meta({
            layout: {
              label: "Response field",
              placeholder: "email",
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
