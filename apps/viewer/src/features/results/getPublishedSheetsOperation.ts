import { GoogleSheetsAction } from "@typebot.io/blocks-integrations/googleSheets/constants";
import { googleSheetsBlockV5Schema } from "@typebot.io/blocks-integrations/googleSheets/schema";
import { typebotLinkBlockSchema } from "@typebot.io/blocks-logic/typebotLink/schema";
import {
  ComparisonOperators,
  LogicalOperator,
} from "@typebot.io/conditions/constants";
import prisma from "@typebot.io/prisma";
import { z } from "@typebot.io/zod";

/**
 * Resolve the workspace from the result and check the published operation.
 * Old clients omit the block identity. In that case all matching blocks must
 * agree on how many rows the browser may receive.
 */
export const getPublishedSheetsOperation = async ({
  body,
  spreadsheetId,
  sheetId,
}: {
  body: unknown;
  spreadsheetId: string;
  sheetId: string;
}) => {
  const request = operation.safeParse(body);
  if (!request.success || !spreadsheetId || !sheetId) return;
  const input = request.data;
  const result = await prisma.result.findFirst({
    where: {
      id: input.resultId,
      isArchived: { not: true },
      typebot: {
        isArchived: false,
        isClosed: false,
        workspace: { isQuarantined: false, isSuspended: false },
      },
    },
    select: {
      id: true,
      typebot: {
        select: {
          id: true,
          workspaceId: true,
          publishedTypebot: { select: { typebotId: true, groups: true } },
        },
      },
    },
  });
  if (!result || result.id !== input.resultId) return;
  const { workspaceId, publishedTypebot } = result.typebot;
  if (!publishedTypebot) return;
  const seen = new Set([result.typebot.id]);
  let bots = [publishedTypebot];
  let candidate: ReturnType<typeof matchSheetsBlock>;
  // The old engine runs linked groups using the original result. Follow only
  // published links in the same workspace and visit each bot at most once.
  while (bots.length) {
    const links = new Set<string>();
    for (const bot of bots) {
      const groups = publishedGroups.safeParse(bot.groups);
      if (!groups.success) continue;
      for (const group of groups.data) {
        for (const block of group.blocks) {
          const link = typebotLinkBlockSchema.safeParse(block);
          const target = link.success
            ? link.data.options?.typebotId
            : undefined;
          if (target && target !== "current" && !seen.has(target))
            links.add(target);
          if (input.source && input.source.typebotId !== bot.typebotId)
            continue;
          const match = matchSheetsBlock({
            block,
            input,
            spreadsheetId,
            sheetId,
          });
          if (!match) continue;
          if (input.source || input.action !== GoogleSheetsAction.GET)
            return { ...match, workspaceId };
          if (
            candidate &&
            candidate.totalRowsToExtract !== match.totalRowsToExtract
          )
            return;
          candidate = match;
        }
      }
    }
    if (!links.size) break;
    for (const id of links) seen.add(id);
    const linked = await prisma.publicTypebot.findMany({
      where: {
        typebotId: { in: [...links] },
        typebot: { workspaceId, isArchived: false, isClosed: false },
      },
      select: {
        typebotId: true,
        groups: true,
        typebot: { select: { workspaceId: true } },
      },
    });
    bots = linked.filter(
      (bot) =>
        links.has(bot.typebotId) && bot.typebot.workspaceId === workspaceId,
    );
  }
  if (candidate) return { ...candidate, workspaceId };
};

const matchSheetsBlock = ({
  block,
  input,
  spreadsheetId,
  sheetId,
}: {
  block: unknown;
  input: z.infer<typeof operation>;
  spreadsheetId: string;
  sheetId: string;
}) => {
  const parsed = googleSheetsBlockV5Schema.safeParse(block);
  if (
    !parsed.success ||
    (input.source && input.source.blockId !== parsed.data.id)
  )
    return;
  const options = parsed.data.options;
  if (
    !options?.action ||
    options.action !== input.action ||
    options.credentialsId !== input.credentialsId ||
    options.spreadsheetId !== spreadsheetId ||
    options.sheetId !== sheetId
  )
    return;
  if (options.action === GoogleSheetsAction.GET) {
    const columns =
      typeof input.columns === "string" ? [input.columns] : input.columns;
    if (
      !columns?.length ||
      !options.cellsToExtract ||
      columns.length !== options.cellsToExtract.length ||
      !options.cellsToExtract.every((cell, i) => cell.column === columns[i])
    )
      return;
    if (options.referenceCell) {
      if (!matchesCell(options.referenceCell, input.referenceCell)) return;
    } else {
      const filter = options.filter;
      const comparisons = filter?.comparisons;
      const provided = input.filter;
      if (
        input.referenceCell ||
        !comparisons?.length ||
        !provided ||
        (filter?.logicalOperator ?? LogicalOperator.AND) !==
          provided.logicalOperator ||
        comparisons.length !== provided.comparisons.length ||
        !comparisons.every(
          (cell, i) =>
            cell.comparisonOperator ===
              provided.comparisons[i].comparisonOperator &&
            matchesCell(cell, provided.comparisons[i]),
        )
      )
        return;
    }
  } else {
    const cells =
      options.action === GoogleSheetsAction.INSERT_ROW
        ? options.cellsToInsert
        : options.cellsToUpsert;
    const values = input.values;
    const configured = cells?.filter((cell) => cell.column && cell.value);
    if (
      !values ||
      !configured?.length ||
      new Set(configured.map((cell) => cell.column)).size !==
        configured.length ||
      configured.length !== Object.keys(values).length ||
      !configured.every(
        (cell) =>
          cell.column &&
          Object.hasOwn(values, cell.column) &&
          matchesValue(cell.value, values[cell.column]),
      )
    )
      return;
    if (
      options.action === GoogleSheetsAction.UPDATE_ROW &&
      (!options.referenceCell ||
        !matchesCell(options.referenceCell, input.referenceCell))
    )
      return;
  }
  return {
    ...input,
    totalRowsToExtract:
      options.action === GoogleSheetsAction.GET
        ? (options.totalRowsToExtract ?? "All")
        : undefined,
  };
};

const matchesCell = (
  expected: { column?: string; value?: string },
  actual?: { column: string; value: string },
) =>
  !!actual &&
  expected.column === actual.column &&
  matchesValue(expected.value, actual.value);

// The old engine substitutes form values in the browser, before saving them.
const matchesValue = (template: string | undefined, value: string) => {
  const parts = (template ?? "").split(/\{\{.*?\}\}/g);
  if (parts.length === 1) return value === parts[0];
  if (!value.startsWith(parts[0])) return false;
  let offset = parts[0].length;
  for (const part of parts.slice(1, -1)) {
    const next = value.indexOf(part, offset);
    if (next < 0) return false;
    offset = next + part.length;
  }
  return value.slice(offset).endsWith(parts[parts.length - 1]);
};

const publishedGroups = z.array(z.object({ blocks: z.array(z.unknown()) }));
const cell = z.object({ column: z.string().min(1), value: z.string() });
const operation = z.object({
  resultId: z.string().min(1),
  resultWriteKey: z.string().optional(),
  source: z
    .object({ typebotId: z.string().min(1), blockId: z.string().min(1) })
    .optional(),
  credentialsId: z.string().min(1),
  action: z.nativeEnum(GoogleSheetsAction),
  columns: z.union([z.string(), z.array(z.string())]).optional(),
  values: z.record(z.string(), z.string()).optional(),
  referenceCell: cell.optional(),
  filter: z
    .object({
      comparisons: z.array(
        cell.extend({ comparisonOperator: z.nativeEnum(ComparisonOperators) }),
      ),
      logicalOperator: z.nativeEnum(LogicalOperator),
    })
    .optional(),
});
