import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from "node:crypto";

const SEAL_VERSION = "v1";
const IV_BYTES = 12;
const TAG_BYTES = 16;

export type SecretBox = {
  seal(plaintext: string, context: string): string;
  open(payload: string, context: string): string;
};

export function createSecretBox(appKey: string, purpose: string): SecretBox {
  let derived: Buffer | undefined;
  const keyOf = () => {
    if (!appKey) throw new Error(`Missing APP_ENCRYPTION_KEY for ${purpose}`);
    derived ??= Buffer.from(hkdfSync("sha256", appKey, "", purpose, 32));
    return derived;
  };
  return {
    seal(plaintext, context) {
      const iv = randomBytes(IV_BYTES);
      const cipher = createCipheriv("aes-256-gcm", keyOf(), iv);
      cipher.setAAD(Buffer.from(context, "utf8"));
      const body = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
      return `${SEAL_VERSION}.${Buffer.concat([iv, cipher.getAuthTag(), body]).toString("base64url")}`;
    },
    open(payload, context) {
      const [version, data] = payload.split(".");
      if (version !== SEAL_VERSION || !data) throw new Error(`Unsupported secret format for ${purpose}`);
      const raw = Buffer.from(data, "base64url");
      const decipher = createDecipheriv("aes-256-gcm", keyOf(), raw.subarray(0, IV_BYTES));
      decipher.setAAD(Buffer.from(context, "utf8"));
      decipher.setAuthTag(raw.subarray(IV_BYTES, IV_BYTES + TAG_BYTES));
      return Buffer.concat([decipher.update(raw.subarray(IV_BYTES + TAG_BYTES)), decipher.final()]).toString("utf8");
    },
  };
}
