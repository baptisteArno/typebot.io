import { createHash } from "node:crypto";

export const getCredentialsVersion = ({
  name,
  data,
  iv,
}: {
  name: string;
  data: string;
  iv: string;
}) =>
  createHash("sha256")
    .update(JSON.stringify([name, data, iv]))
    .digest("base64url");
