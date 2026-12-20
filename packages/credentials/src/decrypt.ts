import { credentialCipher } from "./credentialCipher";

export const decrypt = async (encryptedData: string, iv: string) =>
  (await credentialCipher().open(encryptedData, iv)).value;
