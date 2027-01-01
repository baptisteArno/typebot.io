import { isLogicBlock } from "@typebot.io/blocks-core/helpers";
import { IntegrationBlockType } from "@typebot.io/blocks-integrations/constants";
import type { IntegrationBlock } from "@typebot.io/blocks-integrations/schema";
import { LogicBlockType } from "@typebot.io/blocks-logic/constants";
import type { LogicBlock } from "@typebot.io/blocks-logic/schema";
import type { SessionState } from "@typebot.io/chat-session/schemas";
import { forgedBlocks } from "@typebot.io/forge-repository/definitions";
import type { ForgedBlock } from "@typebot.io/forge-repository/schemas";
import type { ExecuteIntegrationResponse } from "../types";
import { updateVariablesInSession } from "../updateVariablesInSession";
import { isPreviewedWithoutEditAccess } from "./isPreviewedWithoutEditAccess";

export const skipBlockPreviewedWithoutEditAccess = async (
  block: LogicBlock | IntegrationBlock | ForgedBlock,
  { state }: { state: SessionState },
): Promise<ExecuteIntegrationResponse | undefined> => {
  const blockRequiringEditAccess = parseBlockRequiringEditAccess(block);
  if (!blockRequiringEditAccess || !(await isPreviewedWithoutEditAccess(state)))
    return;
  const { name, setVariableIds } = blockRequiringEditAccess;
  const { updatedState, newSetVariableHistory } = updateVariablesInSession({
    state,
    currentBlockId: block.id,
    newVariables: state.typebotsQueue[0].typebot.variables
      .filter(({ id }) => setVariableIds.includes(id))
      .map((variable) => ({ ...variable, value: null })),
  });
  return {
    outgoingEdgeId: block.outgoingEdgeId,
    newSessionState: updatedState,
    newSetVariableHistory,
    logs: [
      {
        status: "info",
        context: name,
        description: "Skipped when you preview a bot you can't edit",
      },
    ],
  };
};

const parseBlockRequiringEditAccess = (
  block: LogicBlock | IntegrationBlock | ForgedBlock,
): { name: string; setVariableIds: (string | undefined)[] } | undefined => {
  if (isLogicBlock(block))
    return block.type === LogicBlockType.SCRIPT
      ? { name: "Script", setVariableIds: [] }
      : undefined;
  switch (block.type) {
    case IntegrationBlockType.CHATWOOT:
    case IntegrationBlockType.EMAIL:
    case IntegrationBlockType.GOOGLE_ANALYTICS:
    case IntegrationBlockType.PIXEL:
      return;
    case IntegrationBlockType.HTTP_REQUEST:
    case IntegrationBlockType.ZAPIER:
    case IntegrationBlockType.MAKE_COM:
    case IntegrationBlockType.PABBLY_CONNECT:
      return {
        name:
          block.type === IntegrationBlockType.HTTP_REQUEST
            ? "HTTP request"
            : block.type,
        setVariableIds:
          block.options?.responseVariableMapping?.map(
            ({ bodyPath, variableId }) => (bodyPath ? variableId : undefined),
          ) ?? [],
      };
    case IntegrationBlockType.GOOGLE_SHEETS:
      return {
        name: block.type,
        setVariableIds:
          block.options && "cellsToExtract" in block.options
            ? (block.options.cellsToExtract?.map(
                ({ variableId }) => variableId,
              ) ?? [])
            : [],
      };
    case IntegrationBlockType.OPEN_AI:
      return {
        name: block.type,
        setVariableIds:
          block.options?.task === "Create chat completion"
            ? (block.options.responseMapping?.map(
                ({ variableId }) => variableId,
              ) ?? [])
            : block.options?.task === "Create speech"
              ? [block.options.saveUrlInVariableId]
              : [],
      };
    default: {
      const blockDef = forgedBlocks[block.type];
      const action = blockDef.actions.find(
        ({ name }) => name === block.options?.action,
      );
      return {
        name: blockDef.name,
        setVariableIds: action?.getSetVariableIds?.(block.options) ?? [],
      };
    }
  }
};
