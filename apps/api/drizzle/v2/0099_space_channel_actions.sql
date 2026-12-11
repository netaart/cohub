ALTER TABLE "v2"."space_channels" ADD COLUMN "actions" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "v2"."user_connections" ADD COLUMN "signed_in_at" timestamp with time zone DEFAULT now() NOT NULL;--> statement-breakpoint
UPDATE "v2"."user_connections" SET "signed_in_at" = "updated_at";