import { WorkflowsRpcClientConfig } from "@typebot.io/config";
import { WorkflowsRpcClientProtocolLayer } from "@typebot.io/config/workflowsRpcProtocol";
import { Effect } from "effect";
import { Rpc, RpcClient, RpcGroup } from "effect/unstable/rpc";
import {
  type DeleteWorkspaceRequest,
  DeleteWorkspaceWorkflow,
} from "./deleteWorkspaceWorkflow";

export class WorkspacesWorkflowsRpc extends RpcGroup.make(
  Rpc.make("StartDeleteWorkspaceWorkflow", {
    payload: DeleteWorkspaceWorkflow.payloadSchema,
  }),
) {}

export const WorkspacesWorkflowsRpcLayer = WorkspacesWorkflowsRpc.toLayer(
  Effect.succeed({
    StartDeleteWorkspaceWorkflow: (payload) =>
      DeleteWorkspaceWorkflow.execute(payload, { discard: true }).pipe(
        Effect.asVoid,
      ),
  }),
);

// Revocation and the request have already committed. The worker also picks
// up requests interrupted between that commit and delivery of this RPC.
export const sendDeleteWorkspaceRequest = (payload: DeleteWorkspaceRequest) =>
  Effect.gen(function* () {
    const client = yield* RpcClient.make(WorkspacesWorkflowsRpc);
    yield* client.StartDeleteWorkspaceWorkflow(payload);
  }).pipe(Effect.provide(WorkflowsRpcClientProtocolLayer), Effect.scoped);

export const tryStartDeleteWorkspaceWorkflow = (
  payload: DeleteWorkspaceRequest,
) =>
  sendDeleteWorkspaceRequest(payload).pipe(
    Effect.provide(WorkflowsRpcClientConfig.layer),
    Effect.timeout("2 seconds"),
    Effect.catchCause(() =>
      Effect.logWarning(
        "Workspace deletion awaiting worker pickup",
        payload.workflowId,
      ),
    ),
    Effect.runPromise,
  );
