import { authenticateRealtimeToken, openVoiceCall, VoiceCallApiError, type VoiceCallGrant } from "../api-client.js";

const RETRY_MS = 5_000;

export type TokenRenewalInput = {
  userId: string;
  spaceId: string;
  sessionId: string | null;
  token: string;
  expiresAt: number;
};

type TokenRenewalOptions = {
  stopped(): boolean;
  onRetry(error: unknown): void;
};

export async function authorizeTokenRenewal(input: TokenRenewalInput, options: TokenRenewalOptions): Promise<{ grant: VoiceCallGrant; expiresAt: number } | null> {
  while (!options.stopped()) {
    try {
      return await attempt(input);
    } catch (error) {
      if (error instanceof VoiceCallApiError && error.status < 500 && error.status !== 429) return null;
      if (options.stopped()) return null;
      options.onRetry(error);
      await new Promise((resolve) => setTimeout(resolve, RETRY_MS));
    }
  }
  return null;
}

async function attempt({ expiresAt: replacedAt, ...caller }: TokenRenewalInput) {
  const auth = await authenticateRealtimeToken({ token: caller.token });
  if (!auth.ok) {
    if (auth.unavailable) throw new Error("Token check is unavailable");
    return null;
  }
  const expiresAt = auth.appSessionExpiresAt ?? 0;
  if (auth.user.uuid !== caller.userId || expiresAt <= replacedAt) return null;
  return { grant: await openVoiceCall(caller), expiresAt };
}
