CREATE TABLE "v2"."machine_grants" (
	"machine_id" uuid NOT NULL,
	"grantee_id" varchar(255) NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "v2_pk_machine_grants" PRIMARY KEY("machine_id","grantee_id")
);
--> statement-breakpoint
CREATE TABLE "v2"."machine_runs" (
	"task_run_id" uuid PRIMARY KEY NOT NULL,
	"machine_id" uuid NOT NULL,
	"stop_requested_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "v2"."machines" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" varchar(255) NOT NULL,
	"name" varchar(63) NOT NULL,
	"hostname" varchar(255) NOT NULL,
	"os" varchar(32) NOT NULL,
	"arch" varchar(32) NOT NULL,
	"version" varchar(64),
	"credential_hash" varchar(64) NOT NULL,
	"connection_id" varchar(64),
	"instance_id" varchar(64),
	"connected_at" timestamp with time zone,
	"last_seen_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "v2"."space_sandboxes" ADD COLUMN "machine_id" uuid;--> statement-breakpoint
ALTER TABLE "v2"."space_sandboxes" ADD COLUMN "machine_root" text;--> statement-breakpoint
ALTER TABLE "v2"."space_sandboxes" ADD COLUMN "machine_binding" uuid;--> statement-breakpoint
CREATE INDEX "v2_idx_machine_grants_grantee" ON "v2"."machine_grants" USING btree ("grantee_id");--> statement-breakpoint
CREATE INDEX "v2_idx_machine_runs_machine_created" ON "v2"."machine_runs" USING btree ("machine_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "v2_uq_machines_user_name" ON "v2"."machines" USING btree ("user_id","name");--> statement-breakpoint
CREATE UNIQUE INDEX "v2_uq_machines_credential_hash" ON "v2"."machines" USING btree ("credential_hash");--> statement-breakpoint
CREATE UNIQUE INDEX "v2_uq_space_sandboxes_machine_root" ON "v2"."space_sandboxes" USING btree ("machine_id","machine_root") WHERE "v2"."space_sandboxes"."machine_id" is not null;--> statement-breakpoint
ALTER TABLE "v2"."space_sandboxes" ADD CONSTRAINT "v2_chk_space_sandboxes_machine" CHECK (("v2"."space_sandboxes"."machine_id" is null and "v2"."space_sandboxes"."machine_root" is null and "v2"."space_sandboxes"."machine_binding" is null) or ("v2"."space_sandboxes"."machine_id" is not null and "v2"."space_sandboxes"."machine_root" is not null and "v2"."space_sandboxes"."machine_binding" is not null and "v2"."space_sandboxes"."provider" = 'local'));