CREATE TABLE "v2"."session_hook_states" (
	"session_id" uuid NOT NULL,
	"user_id" varchar(255) NOT NULL,
	"scope" text NOT NULL,
	"path" text NOT NULL,
	"version" integer NOT NULL,
	"state" jsonb,
	"revision" uuid DEFAULT gen_random_uuid() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "v2_pk_session_hook_states" PRIMARY KEY("session_id","user_id","scope","path")
);
--> statement-breakpoint
ALTER TABLE "v2"."session_hook_states" ADD CONSTRAINT "session_hook_states_session_id_space_sessions_id_fk" FOREIGN KEY ("session_id") REFERENCES "v2"."space_sessions"("id") ON DELETE cascade ON UPDATE no action;