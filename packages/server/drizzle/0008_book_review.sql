CREATE TABLE "book_reviews" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"work_id" uuid NOT NULL,
	"action" text NOT NULL,
	"age_from" smallint,
	"age_to" smallint,
	"reason" text,
	"reviewer" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "book_reviews_action_ck" CHECK ("book_reviews"."action" IN ('approve', 'set-age', 'hide', 'unhide'))
);
--> statement-breakpoint
ALTER TABLE "works" DROP CONSTRAINT "works_age_source_ck";--> statement-breakpoint
ALTER TABLE "accounts" ADD COLUMN "is_admin" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "works" ADD COLUMN "hidden_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "works" ADD COLUMN "hidden_reason" text;--> statement-breakpoint
ALTER TABLE "works" ADD COLUMN "reviewed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "book_reviews" ADD CONSTRAINT "book_reviews_work_id_works_id_fk" FOREIGN KEY ("work_id") REFERENCES "public"."works"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "book_reviews_work_idx" ON "book_reviews" USING btree ("work_id","created_at");--> statement-breakpoint
ALTER TABLE "works" ADD CONSTRAINT "works_age_source_ck" CHECK ("works"."age_source" IN ('source', 'rule', 'class', 'editor'));