import type { VariableStore } from "@typebot.io/forge/types";

export const clearSavedVariables = (
  variables: Pick<VariableStore, "set">,
  variableIds: string[] | undefined,
) => variables.set((variableIds ?? []).map((id) => ({ id, value: null })));
