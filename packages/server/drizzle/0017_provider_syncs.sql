CREATE TABLE "provider_syncs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"provider_id" uuid NOT NULL,
	"format" text NOT NULL,
	"url" text NOT NULL,
	"interval_minutes" integer DEFAULT 360 NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	"etag" text,
	"last_status" text,
	"last_error" text,
	"last_started_at" timestamp with time zone,
	"last_finished_at" timestamp with time zone,
	"next_run_at" timestamp with time zone DEFAULT now() NOT NULL,
	"seen" integer DEFAULT 0 NOT NULL,
	"added" integer DEFAULT 0 NOT NULL,
	"updated" integer DEFAULT 0 NOT NULL,
	"marked_out" integer DEFAULT 0 NOT NULL,
	"waiting" integer DEFAULT 0 NOT NULL,
	"failed" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "provider_syncs_url_uq" UNIQUE("provider_id","url"),
	CONSTRAINT "provider_syncs_format_ck" CHECK ("provider_syncs"."format" IN ('offers-feed', 'library-holdings')),
	CONSTRAINT "provider_syncs_status_ck" CHECK ("provider_syncs"."last_status" IS NULL OR "provider_syncs"."last_status" IN ('ok', 'not-modified', 'failed')),
	CONSTRAINT "provider_syncs_interval_ck" CHECK ("provider_syncs"."interval_minutes" BETWEEN 15 AND 1440)
);
--> statement-breakpoint
ALTER TABLE "provider_syncs" ADD CONSTRAINT "provider_syncs_provider_id_providers_id_fk" FOREIGN KEY ("provider_id") REFERENCES "public"."providers"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "provider_syncs_due_idx" ON "provider_syncs" USING btree ("next_run_at");