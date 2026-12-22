import { createUploadProxyCorsHeaders } from "@typebot.io/lib/s3/createUploadProxyCorsHeaders";
import {
  SignedUploadProxyError,
  uploadFileFromSignedUploadProxyToken,
} from "@typebot.io/lib/s3/signedUploadProxy";
import { withUploadOwner } from "@typebot.io/typebot/helpers/withUploadOwner";

type RouteContext = {
  params: Promise<{ token: string }>;
};

export const runtime = "nodejs";

export const OPTIONS = (request: Request) =>
  new Response(null, {
    status: 204,
    headers: createUploadProxyCorsHeaders(request),
  });

export const PUT = async (request: Request, context: RouteContext) =>
  handleUploadRequest(request, context);

const handleUploadRequest = async (request: Request, context: RouteContext) => {
  try {
    const { token } = await context.params;
    await uploadFileFromSignedUploadProxyToken({
      token,
      request,
      withOwner: withUploadOwner,
    });

    return new Response(null, {
      status: 204,
      headers: createUploadProxyCorsHeaders(request),
    });
  } catch (error) {
    if (error instanceof SignedUploadProxyError)
      return new Response(error.message, {
        status: error.statusCode,
        headers: createUploadProxyCorsHeaders(request),
      });

    console.error(error);
    return new Response("Could not upload file", {
      status: 500,
      headers: createUploadProxyCorsHeaders(request),
    });
  }
};
