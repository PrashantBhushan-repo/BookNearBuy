CREATE TABLE "work_embeddings" (
	"work_id" uuid PRIMARY KEY NOT NULL,
	"model" text NOT NULL,
	"text_hash" text NOT NULL,
	"embedding" vector(384) NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "work_similar" (
	"work_id" uuid NOT NULL,
	"similar_id" uuid NOT NULL,
	"rank" smallint NOT NULL,
	"score" real NOT NULL,
	CONSTRAINT "work_similar_work_id_similar_id_pk" PRIMARY KEY("work_id","similar_id")
);
--> statement-breakpoint
ALTER TABLE "work_embeddings" ADD CONSTRAINT "work_embeddings_work_id_works_id_fk" FOREIGN KEY ("work_id") REFERENCES "public"."works"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "work_similar" ADD CONSTRAINT "work_similar_work_id_works_id_fk" FOREIGN KEY ("work_id") REFERENCES "public"."works"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "work_similar" ADD CONSTRAINT "work_similar_similar_id_works_id_fk" FOREIGN KEY ("similar_id") REFERENCES "public"."works"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "work_similar_rank_idx" ON "work_similar" USING btree ("work_id","rank");