CREATE TABLE "v2"."contributions" (
	"source" text NOT NULL,
	"source_id" text NOT NULL,
	"sender_id" varchar(255) NOT NULL,
	"recipient_user_id" varchar(255),
	"recipient_space_id" uuid,
	"app_id" uuid,
	"amount" bigint NOT NULL,
	"credit_parts" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"settled_at" timestamp with time zone NOT NULL,
	CONSTRAINT "contributions_source_source_id_pk" PRIMARY KEY("source","source_id"),
	CONSTRAINT "contributions_target" CHECK (("v2"."contributions"."source" = 'gift' and "v2"."contributions"."recipient_user_id" is not null and "v2"."contributions"."recipient_space_id" is null) or ("v2"."contributions"."source" in ('transfer', 'checkout') and "v2"."contributions"."recipient_user_id" is null and "v2"."contributions"."recipient_space_id" is not null)),
	CONSTRAINT "contributions_amount" CHECK ("v2"."contributions"."amount" > 0 or ("v2"."contributions"."source" = 'checkout' and "v2"."contributions"."amount" = 0))
);
--> statement-breakpoint
CREATE INDEX "v2_idx_contributions_sent" ON "v2"."contributions" USING btree ("sender_id","settled_at");--> statement-breakpoint
CREATE INDEX "v2_idx_contributions_received" ON "v2"."contributions" USING btree ("recipient_user_id","settled_at") WHERE "v2"."contributions"."recipient_user_id" is not null;--> statement-breakpoint
CREATE INDEX "v2_idx_contributions_space" ON "v2"."contributions" USING btree ("recipient_space_id","settled_at") WHERE "v2"."contributions"."recipient_space_id" is not null;