CREATE TABLE "outbound_daily" (
	"day" date NOT NULL,
	"provider_id" uuid NOT NULL,
	"edition_id" uuid NOT NULL,
	"action" text NOT NULL,
	"clicks" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "outbound_daily_day_provider_id_edition_id_action_pk" PRIMARY KEY("day","provider_id","edition_id","action"),
	CONSTRAINT "outbound_daily_action_ck" CHECK ("outbound_daily"."action" IN ('directions', 'website'))
);
--> statement-breakpoint
ALTER TABLE "offers" ADD COLUMN "url" text;--> statement-breakpoint
ALTER TABLE "outbound_daily" ADD CONSTRAINT "outbound_daily_provider_id_providers_id_fk" FOREIGN KEY ("provider_id") REFERENCES "public"."providers"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "outbound_daily" ADD CONSTRAINT "outbound_daily_edition_id_editions_id_fk" FOREIGN KEY ("edition_id") REFERENCES "public"."editions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "outbound_daily_provider_idx" ON "outbound_daily" USING btree ("provider_id","day");