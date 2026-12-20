import { env } from "@typebot.io/env";

const context = new TextEncoder().encode("typebot:credentials:k1");

export const credentialCipher = () => {
  const phase = env.CREDENTIALS_PHASE;
  const unversioned =
    phase === undefined && env.CREDENTIALS_KEY_1 === undefined;
  const legacy = env.ENCRYPTION_SECRET;
  const next = env.CREDENTIALS_KEY_1;
  if (
    !unversioned &&
    phase !== "prepare" &&
    phase !== "active" &&
    phase !== "retired"
  )
    throw invalid();
  if (!unversioned && (!next || !/^[0-9a-f]{64}$/.test(next))) throw invalid();
  const currentKey = next
    ? new Uint8Array(Buffer.from(next, "hex"))
    : undefined;
  const previousKey = legacy && new Uint8Array(Buffer.from(legacy, "utf8"));
  if (
    phase === "retired"
      ? legacy !== undefined
      : !previousKey ||
        previousKey.length !== 32 ||
        (currentKey && Buffer.from(previousKey).equals(currentKey))
  )
    throw invalid();

  const open = async (data: string, iv: string) => {
    try {
      if (typeof data !== "string" || typeof iv !== "string") throw invalid();
      const version = iv.startsWith("k1.") ? 1 : 0;
      const key = version === 1 ? currentKey : previousKey;
      if (!key) throw invalid();
      const { nonce, ciphertext } = decode(data, iv, version);
      const raw = await crypto.subtle.decrypt(
        {
          name: "AES-GCM",
          iv: new Uint8Array(nonce),
          additionalData: version === 1 ? context : undefined,
        },
        await crypto.subtle.importKey("raw", key, "AES-GCM", false, [
          "decrypt",
        ]),
        new Uint8Array(ciphertext),
      );
      return { raw, version, value: parseObject(raw) };
    } catch {
      throw invalid();
    }
  };

  const seal = async (raw: ArrayBuffer) => {
    parseObject(raw);
    const version = phase === "prepare" || unversioned ? 0 : 1;
    const key = version === 1 ? currentKey : previousKey;
    if (!key) throw invalid();
    const nonce = crypto.getRandomValues(new Uint8Array(12));
    const cipher = await crypto.subtle.encrypt(
      {
        name: "AES-GCM",
        iv: nonce,
        additionalData: version === 1 ? context : undefined,
      },
      await crypto.subtle.importKey("raw", key, "AES-GCM", false, ["encrypt"]),
      raw,
    );
    const encryptedData = Buffer.from(cipher).toString("base64");
    if (
      env.DATABASE_URL?.startsWith("mysql://") &&
      encryptedData.length > 65535
    )
      throw invalid();
    return {
      encryptedData,
      iv: (version === 1 ? "k1." : "") + Buffer.from(nonce).toString("hex"),
    };
  };

  const reencrypt = async (data: string, iv: string) => {
    const source = await open(data, iv);
    if (source.version === 1) return null;
    if (phase !== "active") throw invalid();
    const next = await seal(source.raw);
    const verified = await open(next.encryptedData, next.iv);
    if (
      verified.version !== 1 ||
      !Buffer.from(verified.raw).equals(new Uint8Array(source.raw))
    )
      throw invalid();
    return next;
  };

  return { open, seal, reencrypt };
};

const parseObject = (raw: ArrayBuffer): object => {
  try {
    const value: unknown = JSON.parse(
      new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(raw),
    );
    if (value === null || typeof value !== "object" || Array.isArray(value))
      throw invalid();
    return value;
  } catch {
    throw invalid();
  }
};

const decode = (data: string, iv: string, version: 0 | 1) => {
  if (version === 0 && /^[a-f0-9]{32}\.[a-f0-9]{32}$/i.test(iv)) {
    if (!data || data.length % 2 || !/^[a-f0-9]+$/i.test(data)) throw invalid();
    return {
      nonce: Buffer.from(iv.slice(0, 32), "hex"),
      ciphertext: Buffer.from(data + iv.slice(33), "hex"),
    };
  }
  const hex = version === 1 ? iv.slice(3) : iv;
  if (!/^[a-f0-9]{24}$/i.test(hex)) throw invalid();
  const ciphertext = Buffer.from(data, "base64");
  if (ciphertext.length <= 16 || ciphertext.toString("base64") !== data)
    throw invalid();
  return { nonce: Buffer.from(hex, "hex"), ciphertext };
};

const invalid = () => new Error("Cannot process stored credentials");
