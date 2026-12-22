import { ORPCError } from "@orpc/server";
import { createId } from "@paralleldrive/cuid2";
import { copyObjects } from "@typebot.io/lib/s3/copyObjects";
import { replaceTypebotUploadUrlsWithNewIds } from "@typebot.io/lib/s3/replaceTypebotUploadUrlsWithNewIds";
import prisma from "@typebot.io/prisma";
import { Plan } from "@typebot.io/prisma/enum";
import { trackEvents } from "@typebot.io/telemetry/trackEvents";
import { getTemplateWithTypebotBySlug } from "@typebot.io/templates/typebots";
import { withUploadOwner } from "@typebot.io/typebot/helpers/withUploadOwner";
import { migrateTypebot } from "@typebot.io/typebot/migrations/migrateTypebot";
import { preprocessTypebot } from "@typebot.io/typebot/preprocessTypebot";
import {
  resultsTablePreferencesSchema,
  type Typebot,
  type TypebotV6,
  typebotV5Schema,
  typebotV6Schema,
} from "@typebot.io/typebot/schemas/typebot";
import type { User } from "@typebot.io/user/schemas";
import { z } from "zod";
import { getUserModeInWorkspace } from "@/features/workspace/helpers/getUserRoleInWorkspace";
import { getReadableUploadsSource } from "../helpers/getReadableUploadsSource";
import {
  sanitizeFolderId,
  sanitizeGroups,
  sanitizeSettings,
  sanitizeVariables,
} from "../helpers/sanitizers";

const omittedProps = {
  id: true,
  whatsAppCredentialsId: true,
  riskLevel: true,
  isClosed: true,
  isArchived: true,
  createdAt: true,
  updatedAt: true,
  customDomain: true,
  workspaceId: true,
  resultsTablePreferences: true,
  selectedThemeTemplateId: true,
  publicId: true,
  spaceId: true,
} as const;

const importingTypebotSchema = z.preprocess(
  preprocessTypebot,
  z.discriminatedUnion("version", [
    typebotV6Schema.omit(omittedProps).extend({
      resultsTablePreferences: resultsTablePreferencesSchema.nullish(),
      selectedThemeTemplateId: z.string().nullish(),
      workspaceId: z.string().optional(),
      id: z.string().optional(),
    }),
    typebotV5Schema.omit(omittedProps).extend({
      resultsTablePreferences: resultsTablePreferencesSchema.nullish(),
      selectedThemeTemplateId: z.string().nullish(),
      workspaceId: z.string().optional(),
      id: z.string().optional(),
    }),
  ]),
);

type ImportingTypebot = z.infer<typeof importingTypebotSchema>;

const migrateImportingTypebot = async (
  typebot: ImportingTypebot,
  newTypebotId: string,
): Promise<TypebotV6> => {
  const fullTypebot = {
    ...typebot,
    id: newTypebotId,
    workspaceId: "dummy workspace id",
    resultsTablePreferences: typebot.resultsTablePreferences ?? null,
    selectedThemeTemplateId: typebot.selectedThemeTemplateId ?? null,
    createdAt: new Date(),
    updatedAt: new Date(),
    customDomain: null,
    isClosed: false,
    isArchived: false,
    whatsAppCredentialsId: null,
    publicId: null,
    riskLevel: null,
    spaceId: null,
  } satisfies Partial<Typebot>;
  try {
    return (await migrateTypebot(fullTypebot)).typebot;
  } catch (error) {
    if (
      error instanceof Error &&
      (error.message === "Start group not found" ||
        error.message === "Start block not found")
    )
      throw new ORPCError("BAD_REQUEST", {
        message: "Invalid typebot file: start event is missing",
      });
    throw error;
  }
};

export const importTypebotInputSchema = z
  .object({
    workspaceId: z
      .string()
      .describe(
        "[Where to find my workspace ID?](../how-to#how-to-find-my-workspaceid)",
      ),
    typebot: importingTypebotSchema.optional(),
    templateSlug: z.string().optional(),
    folderId: z.string().nullable().optional(),
    fromTemplate: z.string().optional(),
  })
  .refine(({ typebot, templateSlug }) => typebot || templateSlug, {
    message: "Either typebot or templateSlug is required",
  });

export const handleImportTypebot = async ({
  input: { typebot, workspaceId, templateSlug, folderId, fromTemplate },
  context: { user },
}: {
  input: z.infer<typeof importTypebotInputSchema>;
  context: { user: Pick<User, "id" | "email"> };
}) => {
  const workspace = await prisma.workspace.findUnique({
    where: { id: workspaceId },
    select: { id: true, members: true, plan: true },
  });
  const userRole = getUserModeInWorkspace(user.id, workspace?.members);
  if (userRole === "guest" || !workspace)
    throw new ORPCError("NOT_FOUND", { message: "Workspace not found" });

  const template = templateSlug
    ? getTemplateWithTypebotBySlug(templateSlug)
    : undefined;

  if (templateSlug && !template)
    throw new ORPCError("NOT_FOUND", { message: "Template not found" });

  const typebotToImport =
    typebot ??
    importingTypebotSchema.parse({
      ...template?.typebot,
      name: template?.template.name,
      folderId,
    });

  const newBotId = createId();

  const newUploadUrlsResponse = await replaceTypebotUploadUrlsWithNewIds({
    typebot: typebotToImport,
    source: typebot
      ? await getReadableUploadsSource({ typebotId: typebot.id, user })
      : undefined,
    target: { workspaceId, typebotId: newBotId },
  });

  const duplicatingBot = await migrateImportingTypebot(
    newUploadUrlsResponse.typebot,
    newBotId,
  );

  const groups = (
    duplicatingBot.groups
      ? await sanitizeGroups(duplicatingBot.groups, {
          workspace,
        })
      : []
  ) as TypebotV6["groups"];

  const newTypebot = await prisma.typebot.create({
    data: {
      id: newBotId,
      version: duplicatingBot.version,
      workspaceId,
      name: duplicatingBot.name,
      icon: duplicatingBot.icon,
      selectedThemeTemplateId: duplicatingBot.selectedThemeTemplateId,
      groups,
      events: duplicatingBot.events ?? undefined,
      theme: duplicatingBot.theme ? duplicatingBot.theme : {},
      settings: duplicatingBot.settings
        ? sanitizeSettings(duplicatingBot.settings, workspace.plan, "create")
        : workspace.plan === Plan.FREE
          ? {
              general: {
                isBrandingEnabled: true,
              },
            }
          : {},
      folderId: await sanitizeFolderId({
        folderId: duplicatingBot.folderId,
        workspaceId: workspace.id,
      }),
      variables: duplicatingBot.variables
        ? sanitizeVariables({
            variables: duplicatingBot.variables,
            groups,
          })
        : [],
      edges: duplicatingBot.edges ?? [],
      resultsTablePreferences:
        duplicatingBot.resultsTablePreferences ?? undefined,
    } satisfies Partial<TypebotV6>,
  });

  const parsedNewTypebot = typebotV6Schema.parse(newTypebot);

  await copyObjects(newUploadUrlsResponse.filesToCopy, withUploadOwner);

  await trackEvents([
    {
      name: "Typebot created",
      workspaceId: parsedNewTypebot.workspaceId,
      typebotId: parsedNewTypebot.id,
      userId: user.id,
      data: {
        template: fromTemplate ?? template?.template.name,
      },
    },
  ]);

  return { typebot: parsedNewTypebot };
};
