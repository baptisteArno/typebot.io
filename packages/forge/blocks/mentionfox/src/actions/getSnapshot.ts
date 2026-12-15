import { createAction, option } from "@typebot.io/forge";
import { isDefined } from "@typebot.io/lib/utils";
import { auth } from "../auth";

export const getSnapshot = createAction({
  auth,
  name: "Snapshot",
  options: option.object({
    subject: option.string.meta({
      layout: {
        label: "Subject",
        isRequired: true,
        helperText: "Who or what to look up: a company, person or publication.",
      },
    }),
    subjectType: option.string.meta({
      layout: {
        label: "Subject type",
        isRequired: true,
        placeholder: "company",
        helperText:
          "Kind of subject, for example company, founder, investor, executive or publication.",
      },
    }),
    company: option.string.meta({
      layout: {
        label: "Employer",
        helperText:
          "Optional. Helps when the subject is a person with a common name.",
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
