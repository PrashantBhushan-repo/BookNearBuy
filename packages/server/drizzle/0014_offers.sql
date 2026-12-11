CREATE TABLE "offers" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"provider_id" uuid NOT NULL,
	"edition_id" uuid NOT NULL,
	"type" text NOT NULL,
	"price_paise" integer NOT NULL,
	"deposit_paise" integer,
	"rental_days" smallint,
	"condition" text,
	"copies" smallint,
	"in_stock" boolean DEFAULT true NOT NULL,
	"note" text,
	"source" text NOT NULL,
	"source_updated_at" timestamp with time zone NOT NULL,
	"last_verified_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "offers_type_ck" CHECK ("offers"."type" IN ('borrow', 'new', 'used', 'rent')),
	CONSTRAINT "offers_source_ck" CHECK ("offers"."source" IN ('portal', 'csv', 'webhook', 'sync')),
	CONSTRAINT "offers_condition_ck" CHECK ("offers"."condition" IS NULL OR "offers"."condition" IN ('like-new', 'good', 'fair')),
	CONSTRAINT "offers_price_ck" CHECK ("offers"."price_paise" >= 0 AND coalesce("offers"."deposit_paise", 0) >= 0),
	CONSTRAINT "offers_rent_ck" CHECK ("offers"."type" <> 'rent' OR "offers"."rental_days" IS NOT NULL),
	CONSTRAINT "offers_used_ck" CHECK ("offers"."type" <> 'used' OR "offers"."condition" IS NOT NULL)
);
--> statement-breakpoint
CREATE TABLE "provider_claims" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"account_id" uuid NOT NULL,
	"provider_id" uuid,
	"new_place" jsonb,
	"role" text NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"reason" text,
	"decided_by" uuid,
	"decided_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "provider_claims_status_ck" CHECK ("provider_claims"."status" IN ('pending', 'approved', 'rejected')),
	CONSTRAINT "provider_claims_target_ck" CHECK (("provider_claims"."provider_id" IS NULL) <> ("provider_claims"."new_place" IS NULL) OR "provider_claims"."status" = 'approved')
);
--> statement-breakpoint
CREATE TABLE "provider_members" (
	"account_id" uuid NOT NULL,
	"provider_id" uuid NOT NULL,
	"role" text DEFAULT 'owner' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "provider_members_account_id_provider_id_pk" PRIMARY KEY("account_id","provider_id"),
	CONSTRAINT "provider_members_role_ck" CHECK ("provider_members"."role" IN ('owner', 'staff'))
);
--> statement-breakpoint
ALTER TABLE "offers" ADD CONSTRAINT "offers_provider_id_providers_id_fk" FOREIGN KEY ("provider_id") REFERENCES "public"."providers"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "offers" ADD CONSTRAINT "offers_edition_id_editions_id_fk" FOREIGN KEY ("edition_id") REFERENCES "public"."editions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "provider_claims" ADD CONSTRAINT "provider_claims_account_id_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "provider_claims" ADD CONSTRAINT "provider_claims_provider_id_providers_id_fk" FOREIGN KEY ("provider_id") REFERENCES "public"."providers"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "provider_claims" ADD CONSTRAINT "provider_claims_decided_by_accounts_id_fk" FOREIGN KEY ("decided_by") REFERENCES "public"."accounts"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "provider_members" ADD CONSTRAINT "provider_members_account_id_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "provider_members" ADD CONSTRAINT "provider_members_provider_id_providers_id_fk" FOREIGN KEY ("provider_id") REFERENCES "public"."providers"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "offers_provider_edition_type_uq" ON "offers" USING btree ("provider_id","edition_id","type");--> statement-breakpoint
CREATE INDEX "offers_edition_idx" ON "offers" USING btree ("edition_id");--> statement-breakpoint
CREATE INDEX "provider_claims_status_idx" ON "provider_claims" USING btree ("status","created_at");--> statement-breakpoint
CREATE INDEX "provider_claims_account_idx" ON "provider_claims" USING btree ("account_id");--> statement-breakpoint
CREATE INDEX "provider_members_provider_idx" ON "provider_members" USING btree ("provider_id");