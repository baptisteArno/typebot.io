import { ORPCError } from "@orpc/server";
import { parseGroups } from "@typebot.io/groups/helpers/parseGroups";
import prisma from "@typebot.io/prisma";
import { DbNull } from "@typebot.io/prisma/enum";
import { settingsSchema } from "@typebot.io/settings/schemas";
import { isWriteTypebotForbidden } from "@typebot.io/typebot/helpers/isWriteTypebotForbidden";
import { migrateTypebot } from "@typebot.io/typebot/migrations/migrateTypebot";
import {
  typebotSchema,
  typebotV5Schema,
  typebotV6Schema,
} from "@typebot.io/typebot/schemas/typebot";
import type { User } from "@typebot.io/user/schemas";
import { z } from "zod";
import { hasProPerks } from "@/features/billing/helpers/hasProPerks";
import { isCloudProdInstance } from "@/helpers/isCloudProdInstance";
import { isPublicIdValid } from "../helpers/isPublicIdValid";
import {
  isCustomDomainNotAvailable,
  isPublicIdNotAvailable,
  sanitizeCustomDomain,
  sanitizeFolderId,
  sanitizeGroups,
  sanitizeSettings,
  sanitizeVariables,
} from "../helpers/sanitizers";

const typebotUpdateSchemaPick = {
  version: true,
  name: true,
  icon: true,
  selectedThemeTemplateId: true,
  groups: true,
  theme: true,
  settings: true,
  folderId: true,
  variables: true,
  edges: true,
  resultsTablePreferences: true,
  publicId: true,
  customDomain: true,
  isClosed: true,
  whatsAppCredentialsId: true,
  riskLevel: true,
  events: true,
  updatedAt: true,
  spaceId: true,
} as const;

export const updateTypebotInputSchema = z.object({
  typebotId: z
    .string()
    .describe(
      "[Where to find my bot's ID?](../how-to#how-to-find-my-typebotid)",
    ),
  typebot: z.union([
    typebotV6Schema.pick(typebotUpdateSchemaPick).partial(),
    typebotV5Schema.pick(typebotUpdateSchemaPick).partial(),
  ]),
  overwrite: z
    .boolean()
    .optional()
    .describe(
      "If true, even if we detect a conflict, we will overwrite push the updates to the typebot",
    ),
});

export const handleUpdateTypebot = async ({
  input: { typebotId, typebot, overwrite },
  context: { user },
}: {
  input: z.infer<typeof updateTypebotInputSchema>;
  context: { user: Pick<User, "id"> };
}) => {
  const existingTypebot = await prisma.typebot.findFirst({
    where: {
      id: typebotId,
    },
    select: {
      version: true,
      groups: true,
      id: true,
      customDomain: true,
      publicId: true,
      collaborators: {
        select: {
          userId: true,
          type: true,
        },
      },
      workspace: {
        select: {
          id: true,
          plan: true,
          isSuspended: true,
          isPastDue: true,
          members: {
            select: {
              userId: true,
              role: true,
            },
          },
        },
      },
      updatedAt: true,
    },
  });

  if (
    !existingTypebot?.id ||
    (await isWriteTypebotForbidden(existingTypebot, user))
  )
    throw new ORPCError("NOT_FOUND", {
      message: "Typebot not found",
    });

  const conflictMarginMs = 5 * 1000;
  if (
    typebot.updatedAt &&
    existingTypebot.updatedAt.getTime() >
      typebot.updatedAt.getTime() + conflictMarginMs &&
    !overwrite
  )
    throw new ORPCError("CONFLICT", {
      message: "Found newer version of the typebot in database",
    });

  if (
    typebot.customDomain &&
    parseHostname(typebot.customDomain) !==
      parseHostname(existingTypebot.customDomain) &&
    !hasProPerks(existingTypebot.workspace)
  )
    throw new ORPCError("FORBIDDEN", {
      message:
        "Adding a custom domain requires the Pro plan or above. Upgrade your workspace, or save this bot without the new domain",
    });

  if (
    typebot.customDomain &&
    existingTypebot.customDomain !== typebot.customDomain &&
    (await isCustomDomainNotAvailable({
      customDomain: typebot.customDomain,
      workspaceId: existingTypebot.workspace.id,
    }))
  )
    throw new ORPCError("BAD_REQUEST", {
      message: "Domain + pathname already in use",
    });

  if (typebot.publicId) {
    if (isCloudProdInstance() && typebot.publicId.length < 4)
      throw new ORPCError("BAD_REQUEST", {
        message: "Public id should be at least 4 characters long",
      });
    if (
      existingTypebot.publicId !== typebot.publicId &&
      (await isPublicIdNotAvailable(typebot.publicId))
    )
      throw new ORPCError("BAD_REQUEST", {
        message: "Public id not available",
      });
  }

  // A version-only downgrade can reactivate persisted legacy references.
  const groups =
    typebot.groups || typebot.version !== undefined
      ? await sanitizeGroups(
          typebot.groups ??
            parseGroups(existingTypebot.groups, {
              typebotVersion: existingTypebot.version,
            }),
          {
            workspace: existingTypebot.workspace,
            typebotId: existingTypebot.id,
          },
        )
      : undefined;

  const newTypebot = await prisma.typebot.update({
    where: {
      id: existingTypebot.id,
    },
    data: {
      version: typebot.version ?? undefined,
      name: typebot.name,
      icon: typebot.icon,
      selectedThemeTemplateId: typebot.selectedThemeTemplateId,
      events: typebot.events ?? undefined,
      groups,
      theme: typebot.theme ? typebot.theme : undefined,
      settings: typebot.settings
        ? sanitizeSettings(
            typebot.settings,
            existingTypebot.workspace.plan,
            "update",
          )
        : undefined,
      folderId: await sanitizeFolderId({
        folderId: typebot.folderId,
        workspaceId: existingTypebot.workspace.id,
      }),
      variables:
        typebot.variables && groups
          ? sanitizeVariables({
              variables: typebot.variables,
              groups,
            })
          : undefined,
      edges: typebot.edges,
      resultsTablePreferences:
        typebot.resultsTablePreferences === null
          ? DbNull
          : typebot.resultsTablePreferences,
      publicId:
        typebot.publicId === null
          ? null
          : typebot.publicId && isPublicIdValid(typebot.publicId)
            ? typebot.publicId
            : undefined,
      customDomain: await sanitizeCustomDomain({
        customDomain: typebot.customDomain,
        workspaceId: existingTypebot.workspace.id,
      }),
      isClosed: typebot.isClosed,
      whatsAppCredentialsId:
        "whatsAppCredentialsId" in typebot
          ? typebot.whatsAppCredentialsId
          : undefined,
      spaceId: typebot.spaceId,
    },
  });

  if (
    "whatsAppCredentialsId" in typebot &&
    typebot.whatsAppCredentialsId === null
  ) {
    const publicTypebot = await prisma.publicTypebot.findUnique({
      where: { typebotId: existingTypebot.id },
      select: {
        id: true,
        settings: true,
      },
    });

    if (publicTypebot)
      await prisma.publicTypebot.update({
        where: { id: publicTypebot.id },
        data: {
          settings: disableWhatsAppSettings(publicTypebot.settings),
        },
      });
  }

  const { typebot: migratedTypebot } = await migrateTypebot(
    typebotSchema.parse(newTypebot),
  );

  return { typebot: migratedTypebot };
};

const parseHostname = (customDomain: string | null) =>
  customDomain?.split("/")[0].toLowerCase();

const disableWhatsAppSettings = (settings: unknown) => {
  const parsedSettings = settingsSchema.parse(settings);
  return {
    ...parsedSettings,
    whatsApp: {
      ...parsedSettings.whatsApp,
      isEnabled: false,
    },
  };
};
