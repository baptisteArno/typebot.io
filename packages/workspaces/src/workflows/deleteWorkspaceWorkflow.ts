import { Schema } from "effect";
import { Workflow } from "effect/unstable/workflow";

export const DeleteWorkspaceWorkflow = Workflow.make({
  name: "DeleteWorkspaceWorkflow",
  payload: {
    workspaceId: Schema.String,
    workflowId: Schema.String,
  },
  idempotencyKey: ({ workflowId, workspaceId }) =>
    JSON.stringify([workspaceId, workflowId]),
});

export type DeleteWorkspaceRequest =
  typeof DeleteWorkspaceWorkflow.payloadSchema.Type;
