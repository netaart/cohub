import "dotenv/config";
import postgres from "postgres";
import * as z from "zod";
import { AutoDL, machineProfile } from "./autodl.js";
import { RenderStorage } from "./storage.js";
import { schedule } from "./scheduler.js";

const env = (key: string) => z.string().trim().min(1).parse(process.env[key]);
const gpu = new AutoDL(env("AUTODL_TOKEN"), machineProfile.parse(JSON.parse(env("BLENDER_PROFILE"))));
const storage = new RenderStorage({
  endpoint: env("BLENDER_S3_ENDPOINT"), region: env("BLENDER_S3_REGION"), bucket: env("BLENDER_S3_BUCKET"),
  accessKeyId: env("BLENDER_S3_ACCESS_KEY_ID"), secretAccessKey: env("BLENDER_S3_SECRET_ACCESS_KEY"),
});
env("BLENDER_GRANTS");
env("SPACE_STORAGE_ROOT");
env("DATABASE_URL");
// This dedicated connection must be session-affine, even when DATABASE_URL uses transaction pooling.
const leader = postgres(env("BLENDER_DIRECT_DATABASE_URL"), {
  max: 1, max_lifetime: null, onclose: () => process.exit(1),
});
const [lock] = await leader`select pg_try_advisory_lock(hashtext('cohub-blender-dispatcher')) as acquired`;
if (!lock?.acquired) throw new Error("A Blender dispatcher is already running");
await schedule(gpu, storage);
