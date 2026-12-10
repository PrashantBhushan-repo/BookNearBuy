CREATE TABLE "work_also_read" (
	"work_id" uuid NOT NULL,
	"other_id" uuid NOT NULL,
	"rank" smallint NOT NULL,
	"together" integer NOT NULL,
	CONSTRAINT "work_also_read_work_id_other_id_pk" PRIMARY KEY("work_id","other_id")
);
--> statement-breakpoint
ALTER TABLE "work_also_read" ADD CONSTRAINT "work_also_read_work_id_works_id_fk" FOREIGN KEY ("work_id") REFERENCES "public"."works"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "work_also_read" ADD CONSTRAINT "work_also_read_other_id_works_id_fk" FOREIGN KEY ("other_id") REFERENCES "public"."works"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "work_also_read_rank_idx" ON "work_also_read" USING btree ("work_id","rank");