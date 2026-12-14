import { APP_DOMAIN_DEFAULT_CNAME_TARGET } from "@cohub/protocol";
export interface WorkerConfig {
  redisUrl: string;
  bullmqRedisUrl: string;
  databaseUrl: string;
  workerSecret: string;
  appEncryptionKey: string;
  googleConnectorGmail?: boolean;
  googleConnectorClientId?: string;
  googleConnectorClientSecret?: string;
  discordClientId?: string;
  discordClientSecret?: string;
  githubClientId?: string;
  githubClientSecret?: string;
  rtcSfuAppId?: string;
  rtcSfuAppSecret?: string;
  spaceStorageRoot: string;
  spaceSystemRoot: string;
  checkpointCacheRoot: string;
  spaceStorageSubpath: string;
  checkpointCacheSubpath: string;
  checkpointAssetThresholdBytes: number;
  platformConfigRoot: string;
  platformSpaceId: string;
  generationApiKey: string;
  generationBaseUrl?: string;
  turnObjectS3Endpoint?: string;
  turnObjectS3Region: string;
  turnObjectS3Bucket?: string;
  turnObjectCdnBaseUrl: string;
  turnObjectS3AccessKeyId?: string;
  turnObjectS3SecretAccessKey?: string;
  publicAssetOssEndpoint?: string;
  publicAssetOssRegion: string;
  publicAssetOssBucket?: string;
  publicAssetOssAccessKeyId?: string;
  publicAssetOssSecretAccessKey?: string;
  userUploadS3Endpoint?: string;
  userUploadS3Region: string;
  userUploadS3Bucket?: string;
  userUploadS3AccessKeyId?: string;
  userUploadS3SecretAccessKey?: string;
  checkpointAssetOssEndpoint?: string;
  checkpointAssetOssRegion: string;
  checkpointAssetOssBucket?: string;
  checkpointAssetOssAccessKeyId?: string;
  checkpointAssetOssSecretAccessKey?: string;
  talesofaiBillingBaseUrl?: string;
  talesofaiBillingBusinessKey?: string;
  talesofaiBillingSpaceWalletBusinessKey?: string;
  talesofaiBillingAdminApiKey?: string;
  env: "dev" | "prod";
  cloudflareSaasApiToken?: string;
  cloudflareSaasZoneId?: string;
  appCustomDomainCnameTarget: string;
  /** Author email for checkpoint git commits. */
  checkpointGitAuthorEmail: string;
  emailUrl?: string;
  emailFrom?: string;
  webOrigin: string;
  apiOrigin?: string;
}

const env = (process.env.ENV === "prod" ? "prod" : "dev") as "dev" | "prod";

const assertRedisUrl = (value: string, envName: string) => {
  if (!value) throw new Error(`Missing required env: ${envName}`);
  try {
    const parsed = new URL(value);
    if (parsed.protocol !== "redis:" && parsed.protocol !== "rediss:") {
      throw new Error("invalid protocol");
    }
  } catch {
    throw new Error(`Invalid ${envName}: must be a redis:// or rediss:// URL`);
  }
};

export const config: WorkerConfig = {
  redisUrl: process.env.REDIS_URL ?? "",
  bullmqRedisUrl: process.env.BULLMQ_REDIS_URL ?? "",
  databaseUrl: process.env.DATABASE_URL ?? "",
  workerSecret: process.env.WORKER_SECRET ?? "",
  appEncryptionKey: process.env.APP_ENCRYPTION_KEY ?? "",
  googleConnectorGmail: process.env.GOOGLE_CONNECTOR_GMAIL !== "false",
  googleConnectorClientId: process.env.GOOGLE_CONNECTOR_CLIENT_ID?.trim() || undefined,
  googleConnectorClientSecret: process.env.GOOGLE_CONNECTOR_CLIENT_SECRET?.trim() || undefined,
  discordClientId: process.env.DISCORD_CLIENT_ID?.trim() || undefined,
  discordClientSecret: process.env.DISCORD_CLIENT_SECRET?.trim() || undefined,
  githubClientId: process.env.GITHUB_APP_CLIENT_ID?.trim() || undefined,
  githubClientSecret: process.env.GITHUB_APP_CLIENT_SECRET?.trim() || undefined,
  rtcSfuAppId: process.env.RTC_SFU_APP_ID?.trim() || undefined,
  rtcSfuAppSecret: process.env.RTC_SFU_APP_SECRET?.trim() || undefined,
  spaceStorageRoot: process.env.SPACE_STORAGE_ROOT ?? "",
  spaceSystemRoot: process.env.SPACE_SYSTEM_ROOT ?? "",
  checkpointCacheRoot: process.env.CHECKPOINT_CACHE_ROOT ?? process.env.SPACE_STORAGE_ROOT ?? "",
  spaceStorageSubpath: process.env.SPACE_STORAGE_SUBPATH ?? (env === "prod" ? "cohub-prod" : "cohub-dev"),
  checkpointCacheSubpath: process.env.CHECKPOINT_CACHE_SUBPATH ?? `${process.env.SPACE_STORAGE_SUBPATH ?? (env === "prod" ? "cohub-prod" : "cohub-dev")}/checkpoints`,
  checkpointAssetThresholdBytes: Number(process.env.CHECKPOINT_ASSET_THRESHOLD_BYTES ?? 4 * 1024 * 1024),
  platformConfigRoot: process.env.PLATFORM_CONFIG_ROOT ?? "/configs",
  platformSpaceId: process.env.PLATFORM_SPACE_ID ?? "",
  generationApiKey: process.env.GENERATION_API_KEY ?? "",
  generationBaseUrl: process.env.GENERATION_BASE_URL?.trim() || undefined,
  turnObjectS3Endpoint: process.env.TURN_OBJECT_S3_ENDPOINT ?? "http://127.0.0.1:9000",
  turnObjectS3Region: process.env.TURN_OBJECT_S3_REGION ?? "us-west-1",
  turnObjectS3Bucket: process.env.TURN_OBJECT_S3_BUCKET ?? "cohub-sessions",
  turnObjectCdnBaseUrl: (process.env.TURN_OBJECT_CDN_BASE_URL ?? "https://sessions.cohub.live").replace(/\/+$/, ""),
  turnObjectS3AccessKeyId: process.env.TURN_OBJECT_S3_ACCESS_KEY_ID,
  turnObjectS3SecretAccessKey: process.env.TURN_OBJECT_S3_SECRET_ACCESS_KEY,
  publicAssetOssEndpoint: process.env.PUBLIC_ASSET_OSS_ENDPOINT,
  publicAssetOssRegion: process.env.PUBLIC_ASSET_OSS_REGION ?? "us-west-1",
  publicAssetOssBucket: process.env.PUBLIC_ASSET_OSS_BUCKET,
  publicAssetOssAccessKeyId: process.env.PUBLIC_ASSET_OSS_ACCESS_KEY_ID,
  publicAssetOssSecretAccessKey: process.env.PUBLIC_ASSET_OSS_SECRET_ACCESS_KEY,
  userUploadS3Endpoint: process.env.USER_UPLOAD_S3_ENDPOINT,
  userUploadS3Region: process.env.USER_UPLOAD_S3_REGION ?? "us-west-1",
  userUploadS3Bucket: process.env.CHAT_ATTACHMENT_S3_BUCKET,
  userUploadS3AccessKeyId: process.env.USER_UPLOAD_S3_ACCESS_KEY_ID,
  userUploadS3SecretAccessKey: process.env.USER_UPLOAD_S3_SECRET_ACCESS_KEY,
  checkpointAssetOssEndpoint: process.env.CHECKPOINT_ASSET_OSS_ENDPOINT ?? process.env.TURN_OBJECT_S3_ENDPOINT ?? "http://127.0.0.1:9000",
  checkpointAssetOssRegion: process.env.CHECKPOINT_ASSET_OSS_REGION ?? process.env.TURN_OBJECT_S3_REGION ?? "us-west-1",
  checkpointAssetOssBucket: process.env.CHECKPOINT_ASSET_OSS_BUCKET ?? process.env.TURN_OBJECT_S3_BUCKET,
  checkpointAssetOssAccessKeyId: process.env.CHECKPOINT_ASSET_OSS_ACCESS_KEY_ID ?? process.env.TURN_OBJECT_S3_ACCESS_KEY_ID,
  checkpointAssetOssSecretAccessKey: process.env.CHECKPOINT_ASSET_OSS_SECRET_ACCESS_KEY ?? process.env.TURN_OBJECT_S3_SECRET_ACCESS_KEY,
  cloudflareSaasApiToken: process.env.CLOUDFLARE_SAAS_API_TOKEN?.trim() || undefined,
  cloudflareSaasZoneId: process.env.CLOUDFLARE_SAAS_ZONE_ID?.trim() || undefined,
  appCustomDomainCnameTarget:
    process.env.APP_CUSTOM_DOMAIN_CNAME_TARGET?.trim().toLowerCase() || APP_DOMAIN_DEFAULT_CNAME_TARGET,
  talesofaiBillingBaseUrl: process.env.TALESOFAI_BILLING_BASE_URL?.replace(/\/+$/, ""),
  talesofaiBillingBusinessKey: process.env.TALESOFAI_BILLING_BUSINESS_KEY,
  talesofaiBillingSpaceWalletBusinessKey: process.env.TALESOFAI_BILLING_SPACE_WALLET_BUSINESS_KEY,
  talesofaiBillingAdminApiKey: process.env.TALESOFAI_BILLING_ADMIN_API_KEY,
  env,
  checkpointGitAuthorEmail: process.env.CHECKPOINT_GIT_AUTHOR_EMAIL?.trim() || "noreply@cohub.live",
  emailUrl: process.env.EMAIL_URL?.trim() || undefined,
  emailFrom: process.env.EMAIL_FROM?.trim() || undefined,
  webOrigin: (process.env.WEB_ORIGIN?.trim() || (env === "prod" ? "https://cohub.live" : "https://dev.cohub.live")).replace(/\/+$/, ""),
  apiOrigin: process.env.PUBLIC_API_ORIGIN?.trim().replace(/\/+$/, "") || undefined,
};

export const assertRequiredConfig = (value: WorkerConfig = config) => {
  assertRedisUrl(value.redisUrl, "REDIS_URL");
  assertRedisUrl(value.bullmqRedisUrl, "BULLMQ_REDIS_URL");
  if (!value.databaseUrl) throw new Error("Missing required env: DATABASE_URL");
  if (!value.workerSecret) throw new Error("Missing required env: WORKER_SECRET");
  if (!value.appEncryptionKey) throw new Error("Missing required env: APP_ENCRYPTION_KEY");
  if (!value.spaceStorageRoot) throw new Error("Missing required env: SPACE_STORAGE_ROOT");
  if (!value.spaceSystemRoot) throw new Error("Missing required env: SPACE_SYSTEM_ROOT");
  if (!value.checkpointCacheRoot) throw new Error("Missing required env: CHECKPOINT_CACHE_ROOT");
};
