CREATE TABLE "v2"."space_env" (
	"space_id" uuid NOT NULL,
	"name" varchar(128) NOT NULL,
	"sealed" text NOT NULL,
	"secret" boolean DEFAULT false NOT NULL,
	"size" integer NOT NULL,
	"updated_by" varchar(255),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "v2_pk_space_env" PRIMARY KEY("space_id","name")
);
