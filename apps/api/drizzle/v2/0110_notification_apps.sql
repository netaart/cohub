CREATE TABLE "v2"."notification_receipts" (
	"key" varchar(64) PRIMARY KEY NOT NULL
);
--> statement-breakpoint
CREATE TABLE "v2"."push_installation_versions" (
	"installation" varchar(64) PRIMARY KEY NOT NULL,
	"version" bigint NOT NULL
);
--> statement-breakpoint
ALTER TABLE "v2"."inbox_items" ALTER COLUMN "kind" SET DATA TYPE varchar(64);--> statement-breakpoint
ALTER TABLE "v2"."notification_preferences" ALTER COLUMN "kind" SET DATA TYPE varchar(64);--> statement-breakpoint
ALTER TABLE "v2"."push_targets" ADD COLUMN "app" varchar(16) DEFAULT 'cohub' NOT NULL;--> statement-breakpoint
ALTER TABLE "v2"."push_targets" ADD COLUMN "environment" varchar(16);--> statement-breakpoint
ALTER TABLE "v2"."push_targets" ADD COLUMN "firebase_project_id" varchar(128);--> statement-breakpoint
ALTER TABLE "v2"."push_targets" ADD COLUMN "binding_version" bigint DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "v2"."push_targets" ADD COLUMN "expires_at" timestamp with time zone;--> statement-breakpoint
CREATE INDEX "v2_idx_push_targets_installation" ON "v2"."push_targets" USING btree ("user_id","app","device_id","firebase_project_id");