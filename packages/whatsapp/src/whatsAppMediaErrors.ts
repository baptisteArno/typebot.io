import { Schema } from "effect";

export class InvalidWhatsAppMediaIdError extends Schema.TaggedErrorClass<InvalidWhatsAppMediaIdError>()(
  "@typebot/InvalidWhatsAppMediaIdError",
  {},
) {}

export class WhatsAppMediaNotFoundError extends Schema.TaggedErrorClass<WhatsAppMediaNotFoundError>()(
  "@typebot/WhatsAppMediaNotFoundError",
  {},
) {}

export class InvalidWhatsAppMediaResponseError extends Schema.TaggedErrorClass<InvalidWhatsAppMediaResponseError>()(
  "@typebot/InvalidWhatsAppMediaResponseError",
  { reason: Schema.String },
) {}
