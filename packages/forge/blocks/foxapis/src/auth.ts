import { createAuth, option } from "@typebot.io/forge";

export const auth = createAuth({
  type: "encryptedCredentials",
  name: "FoxAPIs account",
  schema: option.object({
    apiKey: option.string.meta({
      layout: {
        label: "API key",
        isRequired: true,
        helperText:
          "Get a key with free starting credits [here](https://foxapis.com/trial).",
        inputType: "password",
        withVariableButton: false,
        isDebounceDisabled: true,
      },
    }),
  }),
});
