import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from "node:crypto";

const SEAL_VERSION = "v1";
const IV_BYTES = 12;
const TAG_BYTES = 16;

export type ByokSecretBox = {
  seal(plaintext: string, owner: { userId: string; name: string }): string;
  open(payload: string, owner: { userId: string; name: string }): string;
};

/** AES-256-GCM under a key derived from the app key; ciphertext is bound to its owner and provider name. */
export function createByokSecretBox(appKey: string): ByokSecretBox {
  let derived: Buffer | undefined;
  const keyOf = () => {
    if (!appKey) throw new Error("Missing APP_ENCRYPTION_KEY for BYOK providers");
    derived ??= Buffer.from(hkdfSync("sha256", appKey, "", "cohub/byok-providers/v1", 32));
    return derived;
  };
  const aad = (owner: { userId: string; name: string }) => Buffer.from(`${owner.userId}\0${owner.name}`, "utf8");
  return {
    seal(plaintext, owner) {
      const iv = randomBytes(IV_BYTES);
      const cipher = createCipheriv("aes-256-gcm", keyOf(), iv);
      cipher.setAAD(aad(owner));
      const body = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
      return `${SEAL_VERSION}.${Buffer.concat([iv, cipher.getAuthTag(), body]).toString("base64url")}`;
    },
    open(payload, owner) {
      const [version, data] = payload.split(".");
      if (version !== SEAL_VERSION || !data) throw new Error("Unsupported BYOK secret format");
      const raw = Buffer.from(data, "base64url");
      const decipher = createDecipheriv("aes-256-gcm", keyOf(), raw.subarray(0, IV_BYTES));
      decipher.setAAD(aad(owner));
      decipher.setAuthTag(raw.subarray(IV_BYTES, IV_BYTES + TAG_BYTES));
      return Buffer.concat([decipher.update(raw.subarray(IV_BYTES + TAG_BYTES)), decipher.final()]).toString("utf8");
    },
  };
}
