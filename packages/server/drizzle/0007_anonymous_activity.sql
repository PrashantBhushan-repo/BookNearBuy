CREATE TABLE "book_daily_stats" (
	"work_id" uuid NOT NULL,
	"day" date NOT NULL,
	"views" integer DEFAULT 0 NOT NULL,
	"search_clicks" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "book_daily_stats_work_id_day_pk" PRIMARY KEY("work_id","day")
);
--> statement-breakpoint
CREATE TABLE "book_pairs" (
	"work_a" uuid NOT NULL,
	"work_b" uuid NOT NULL,
	"together" integer DEFAULT 0 NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "book_pairs_work_a_work_b_pk" PRIMARY KEY("work_a","work_b"),
	CONSTRAINT "book_pairs_order_ck" CHECK ("book_pairs"."work_a" < "book_pairs"."work_b")
);
--> statement-breakpoint
ALTER TABLE "book_daily_stats" ADD CONSTRAINT "book_daily_stats_work_id_works_id_fk" FOREIGN KEY ("work_id") REFERENCES "public"."works"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "book_pairs" ADD CONSTRAINT "book_pairs_work_a_works_id_fk" FOREIGN KEY ("work_a") REFERENCES "public"."works"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "book_pairs" ADD CONSTRAINT "book_pairs_work_b_works_id_fk" FOREIGN KEY ("work_b") REFERENCES "public"."works"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "book_daily_stats_day_idx" ON "book_daily_stats" USING btree ("day");--> statement-breakpoint
CREATE INDEX "book_pairs_b_idx" ON "book_pairs" USING btree ("work_b");