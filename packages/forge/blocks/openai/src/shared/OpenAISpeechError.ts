import { Schema } from "effect";

export class OpenAISpeechError extends Schema.TaggedErrorClass<OpenAISpeechError>()(
  "@typebot/OpenAISpeechError",
  {
    message: Schema.String,
    details: Schema.optional(Schema.String),
  },
) {}
