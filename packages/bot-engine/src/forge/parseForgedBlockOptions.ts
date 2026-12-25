import type { SessionStore } from "@typebot.io/runtime-session-store";
import { deepParseVariables } from "@typebot.io/variables/deepParseVariables";
import type { Variable } from "@typebot.io/variables/schemas";

export const parseForgedBlockOptions = <T>(
  options: T,
  params: {
    variables: Variable[];
    sessionStore: SessionStore;
    removeEmptyStrings?: boolean;
  },
) =>
  deepParseVariables(options, {
    ...params,
    // Its variables are injected as data when the function runs.
    isFunctionCodeKeptRaw: true,
  });
