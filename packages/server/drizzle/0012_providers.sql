CREATE TABLE "pincodes" (
	"pincode" text PRIMARY KEY NOT NULL,
	"place" text NOT NULL,
	"district" text,
	"state" text,
	"location" geography(Point, 4326) NOT NULL
);
--> statement-breakpoint
CREATE TABLE "providers" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"slug" text NOT NULL,
	"name" text NOT NULL,
	"kind" text NOT NULL,
	"location" geography(Point, 4326),
	"address" text,
	"area" text,
	"city" text,
	"state" text,
	"pincode" text,
	"phone" text,
	"website" text,
	"opening_hours" text,
	"source" text NOT NULL,
	"source_ref" text NOT NULL,
	"source_updated_at" timestamp with time zone,
	"last_verified_at" timestamp with time zone DEFAULT now() NOT NULL,
	"hidden" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "providers_slug_unique" UNIQUE("slug"),
	CONSTRAINT "providers_kind_ck" CHECK ("providers"."kind" IN ('library', 'bookstore', 'stall', 'online-new', 'online-used', 'rental'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX "providers_source_ref_idx" ON "providers" USING btree ("source","source_ref");--> statement-breakpoint
CREATE INDEX "providers_location_idx" ON "providers" USING gist ("location");--> statement-breakpoint
CREATE INDEX "providers_kind_idx" ON "providers" USING btree ("kind");