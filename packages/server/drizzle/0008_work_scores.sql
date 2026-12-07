CREATE TABLE "work_ratings" (
	"work_id" uuid NOT NULL,
	"source" text NOT NULL,
	"ratings_count" integer NOT NULL,
	"rating_sum" integer NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "work_ratings_work_id_source_pk" PRIMARY KEY("work_id","source"),
	CONSTRAINT "work_ratings_sum_ck" CHECK ("work_ratings"."ratings_count" > 0 AND "work_ratings"."rating_sum" BETWEEN "work_ratings"."ratings_count" AND 5 * "work_ratings"."ratings_count")
);
--> statement-breakpoint
CREATE TABLE "work_scores" (
	"work_id" uuid PRIMARY KEY NOT NULL,
	"bayes_rating" double precision NOT NULL,
	"trending" double precision NOT NULL,
	"popularity" double precision NOT NULL,
	"model_version" text NOT NULL,
	"computed_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
ALTER TABLE "work_ratings" ADD CONSTRAINT "work_ratings_work_id_works_id_fk" FOREIGN KEY ("work_id") REFERENCES "public"."works"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "work_scores" ADD CONSTRAINT "work_scores_work_id_works_id_fk" FOREIGN KEY ("work_id") REFERENCES "public"."works"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "work_scores_popularity_idx" ON "work_scores" USING btree ("popularity");--> statement-breakpoint
CREATE INDEX "work_scores_trending_idx" ON "work_scores" USING btree ("trending");