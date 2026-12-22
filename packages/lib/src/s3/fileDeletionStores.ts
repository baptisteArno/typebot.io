import { env } from "@typebot.io/env";
import { Client } from "minio";
import { z } from "zod";

export const fileDeletionStores = ({
  requireBoth = false,
}: {
  requireBoth?: boolean;
} = {}) => {
  const stores = [];
  if (
    env.S3_ENDPOINT &&
    env.S3_ACCESS_KEY &&
    env.S3_SECRET_KEY &&
    env.S3_BUCKET
  ) {
    // Operational scripts skip env transforms. Never enqueue an endpoint
    // different from the one a validated worker will use.
    const useSSL = z
      .union([
        z.boolean(),
        z.enum(["true", "false"]).transform((v) => v === "true"),
      ])
      .parse(env.S3_SSL ?? true);
    const port = z.coerce
      .number()
      .int()
      .min(1)
      .max(65535)
      .parse(env.S3_PORT ?? (useSSL ? 443 : 80));
    stores.push({
      id: `${useSSL ? "https" : "http"}://${env.S3_ENDPOINT}:${port}/${env.S3_BUCKET}`,
      client: new Client({
        endPoint: env.S3_ENDPOINT,
        port,
        useSSL,
        region: env.S3_REGION,
        accessKey: env.S3_ACCESS_KEY,
        secretKey: env.S3_SECRET_KEY,
      }),
      bucket: env.S3_BUCKET,
    });
  } else if (env.S3_ENDPOINT || env.S3_ACCESS_KEY || env.S3_SECRET_KEY) {
    throw new Error("Incomplete S3 configuration");
  }

  const endPoint = env.S3_CLEANUP_ENDPOINT;
  const bucket = env.S3_CLEANUP_BUCKET;
  const accessKey = env.S3_CLEANUP_ACCESS_KEY;
  const secretKey = env.S3_CLEANUP_SECRET_KEY;
  const region = env.S3_CLEANUP_REGION;
  if (endPoint || bucket || accessKey || secretKey || region) {
    if (!endPoint || !bucket || !accessKey || !secretKey || !region)
      throw new Error("Incomplete secondary storage configuration");
    stores.push({
      id: `https://${endPoint}:443/${bucket}`,
      client: new Client({
        endPoint,
        accessKey,
        secretKey,
        region,
        useSSL: true,
      }),
      bucket,
    });
  }
  // The hosted service has copies in both S3 and the EU R2 jurisdiction.
  // Never finish an archive on the strength of only one configured bucket.
  const cloud =
    env.NEXTAUTH_URL &&
    ["app.typebot.com", "app.typebot.io"].includes(
      new URL(env.NEXTAUTH_URL).hostname,
    );
  if (requireBoth || cloud) {
    const r2 = [env.S3_ENDPOINT, endPoint]
      .map((host) => host?.toLowerCase().replace(/\.$/, ""))
      .filter((host) => host?.endsWith(".r2.cloudflarestorage.com"));
    if (
      stores.length !== 2 ||
      r2.length !== 1 ||
      !r2[0]?.endsWith(".eu.r2.cloudflarestorage.com")
    )
      throw new Error(
        "Both S3 and EU R2 storage are required for cloud file deletion",
      );
  }
  return stores;
};
