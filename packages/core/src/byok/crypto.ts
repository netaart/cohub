import { createSecretBox } from "../security/secret-box.js";

export type ByokSecretBox = {
  seal(plaintext: string, owner: { userId: string; name: string }): string;
  open(payload: string, owner: { userId: string; name: string }): string;
};

export function createByokSecretBox(appKey: string): ByokSecretBox {
  const box = createSecretBox(appKey, "cohub/byok-providers/v1");
  const context = (owner: { userId: string; name: string }) => `${owner.userId}\0${owner.name}`;
  return {
    seal: (plaintext, owner) => box.seal(plaintext, context(owner)),
    open: (payload, owner) => box.open(payload, context(owner)),
  };
}
