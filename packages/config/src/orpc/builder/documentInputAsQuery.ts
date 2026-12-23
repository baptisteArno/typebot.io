import type { OpenAPI } from "@orpc/openapi";

// oRPC documents the input of a DELETE as its body. See readDeleteInput.
export const documentInputAsQuery = ({
  requestBody,
  ...operation
}: OpenAPI.OperationObject): OpenAPI.OperationObject => {
  const schema =
    requestBody && "content" in requestBody
      ? requestBody.content["application/json"]?.schema
      : undefined;
  if (!schema || !("properties" in schema) || !schema.properties)
    throw new Error(`${operation.operationId} has no input to document`);
  const queryParameters = Object.entries(schema.properties).map(
    ([name, property]): OpenAPI.ParameterObject => ({
      name,
      in: "query",
      required: schema.required?.includes(name) ?? false,
      // @ts-expect-error openapi-types gives OpenAPI 3.1 parameters 3.0 schemas.
      schema: property,
    }),
  );
  return {
    ...operation,
    parameters: [...(operation.parameters ?? []), ...queryParameters],
  };
};
