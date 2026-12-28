CREATE TABLE "v2"."user_metadata" (
	"user_uuid" varchar(255) NOT NULL,
	"namespace" varchar(64) NOT NULL,
	"public_data" jsonb NOT NULL,
	"private_data" jsonb NOT NULL,
	"size_bytes" integer NOT NULL,
	CONSTRAINT "v2_pk_user_metadata" PRIMARY KEY("user_uuid","namespace")
);
--> statement-breakpoint
ALTER TABLE "v2"."user_metadata" ADD CONSTRAINT "user_metadata_user_uuid_user_profiles_user_uuid_fk" FOREIGN KEY ("user_uuid") REFERENCES "v2"."user_profiles"("user_uuid") ON DELETE cascade ON UPDATE no action;