import { forgedCredentialsSchemas } from "@typebot.io/forge-repository/credentials";
import { z } from "zod";

export const credentialsBaseSchema = z.object({
  id: z.string(),
  createdAt: z.date(),
  name: z.string(),
  iv: z.string(),
});

const metaWhatsAppCredentialsDataSchema = z.object({
  provider: z.literal("meta").optional(),
  systemUserAccessToken: z.string(),
  wabaId: z.string().optional(),
  phoneNumberId: z.string(),
  appSecret: z.string().optional(),
});

const dialog360WhatsAppCredentialsDataSchema = z.object({
  provider: z.literal("360dialog"),
  apiKey: z.string(),
  webhookSecret: z.string().optional(),
});

// Connections saved before the secret became mandatory may not have one.
export const whatsAppCredentialsDataSchema = z.union([
  metaWhatsAppCredentialsDataSchema,
  dialog360WhatsAppCredentialsDataSchema,
]);

const requiredSecretSchema = z.string().trim().min(1);

const creatableWhatsAppCredentialsDataSchema = z.union([
  metaWhatsAppCredentialsDataSchema.extend({
    appSecret: requiredSecretSchema,
  }),
  dialog360WhatsAppCredentialsDataSchema.extend({
    webhookSecret: requiredSecretSchema,
  }),
]);

// This provider identity is verified server-side and must never be accepted on creation.
export const storedWhatsAppCredentialsDataSchema =
  whatsAppCredentialsDataSchema.and(
    z.object({
      dialogPhoneNumberId: z.string().min(1).optional(),
    }),
  );

export const whatsAppCredentialsSchema = z
  .object({
    type: z.literal("whatsApp"),
    data: whatsAppCredentialsDataSchema,
  })
  .merge(credentialsBaseSchema);
export type WhatsAppCredentials = z.infer<typeof whatsAppCredentialsSchema>;

export const creatableWhatsAppCredentialsSchema =
  whatsAppCredentialsSchema.extend({
    data: creatableWhatsAppCredentialsDataSchema,
  });

export const stripeCredentialsSchema = z
  .object({
    type: z.literal("stripe"),
    data: z.object({
      live: z.object({
        secretKey: z.string(),
        publicKey: z.string(),
      }),
      test: z.object({
        secretKey: z.string().optional(),
        publicKey: z.string().optional(),
      }),
    }),
  })
  .merge(credentialsBaseSchema);
export type StripeCredentials = z.infer<typeof stripeCredentialsSchema>;

export const googleSheetsCredentialsSchema = z
  .object({
    type: z.literal("google sheets"),
    data: z.object({
      refresh_token: z.string().nullish(),
      expiry_date: z.number().nullish(),
      access_token: z.string().nullish(),
      token_type: z.string().nullish(),
      id_token: z.string().nullish(),
      scope: z.string().optional(),
    }),
  })
  .merge(credentialsBaseSchema);
export type GoogleSheetsCredentials = z.infer<
  typeof googleSheetsCredentialsSchema
>;

export const smtpCredentialsSchema = z
  .object({
    type: z.literal("smtp"),
    data: z.object({
      host: z.string().optional(),
      username: z.string().optional(),
      password: z.string().optional(),
      isTlsEnabled: z.boolean().optional(),
      port: z.number(),
      from: z.object({
        email: z.string().optional(),
        name: z.string().optional(),
      }),
    }),
  })
  .merge(credentialsBaseSchema);
export type SmtpCredentials = z.infer<typeof smtpCredentialsSchema>;

export const httpProxyCredentialsSchema = z
  .object({
    type: z.literal("http proxy"),
    data: z.object({
      url: z.string(),
    }),
  })
  .merge(credentialsBaseSchema);
export type HttpProxyCredentials = z.infer<typeof httpProxyCredentialsSchema>;

const credentialsSchema = z.discriminatedUnion("type", [
  smtpCredentialsSchema,
  googleSheetsCredentialsSchema,
  stripeCredentialsSchema,
  whatsAppCredentialsSchema,
  httpProxyCredentialsSchema,
  ...Object.values(forgedCredentialsSchemas),
]);
export type Credentials = z.infer<typeof credentialsSchema>;

const creatableCredentials = z.discriminatedUnion("type", [
  smtpCredentialsSchema,
  googleSheetsCredentialsSchema,
  stripeCredentialsSchema,
  creatableWhatsAppCredentialsSchema,
  ...Object.values(forgedCredentialsSchemas),
]);
export type CreatableCredentials = z.infer<typeof creatableCredentials>;

export const credentialsTypes = [
  "smtp",
  "google sheets",
  "stripe",
  "whatsApp",
  "http proxy",
  ...(Object.keys(forgedCredentialsSchemas) as Array<
    keyof typeof forgedCredentialsSchemas
  >),
] as const;

export const credentialsTypeSchema = z.enum(credentialsTypes);
