import { Schema } from "effect";

export class InvalidWhatsAppMediaIdError extends Schema.TaggedErrorClass<InvalidWhatsAppMediaIdError>()(
  "InvalidWhatsAppMediaIdError",
  {},
) {}

export class WhatsAppMediaNotFoundError extends Schema.TaggedErrorClass<WhatsAppMediaNotFoundError>()(
  "WhatsAppMediaNotFoundError",
  {},
) {}

export class InvalidWhatsAppMediaResponseError extends Schema.TaggedErrorClass<InvalidWhatsAppMediaResponseError>()(
  "InvalidWhatsAppMediaResponseError",
  { message: Schema.String },
) {}

export class WhatsAppMediaRequestError extends Schema.TaggedErrorClass<WhatsAppMediaRequestError>()(
  "WhatsAppMediaRequestError",
  { cause: Schema.Defect },
) {}
