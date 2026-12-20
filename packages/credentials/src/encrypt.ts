import { credentialCipher } from "./credentialCipher";

export const encrypt = async (data: object) =>
  credentialCipher().seal(
    new Uint8Array(new TextEncoder().encode(JSON.stringify(data))).buffer,
  );
