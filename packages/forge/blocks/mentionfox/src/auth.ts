import { createAuth, option } from "@typebot.io/forge";

export const auth = createAuth({
  type: "encryptedCredentials",
  name: "MentionFox account",
  schema: option.object({
    apiKey: option.string.meta({
      layout: {
        label: "API key",
        isRequired: true,
        helperText:
          "Create a key in your MentionFox account [here](https://mentionfox.com/dashboard/mcp-token?ref=typebot).",
        inputType: "password",
        withVariableButton: false,
        isDebounceDisabled: true,
      },
    }),
  }),
});
