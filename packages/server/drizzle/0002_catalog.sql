CREATE TABLE "authors" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"name_key" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "authors_name_key_unique" UNIQUE("name_key")
);
--> statement-breakpoint
CREATE TABLE "covers" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"edition_id" uuid NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"source_url" text NOT NULL,
	"storage_prefix" text,
	"width" smallint,
	"height" smallint,
	"blurhash" text,
	"error" text,
	"fetched_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "covers_edition_id_unique" UNIQUE("edition_id"),
	CONSTRAINT "covers_status_ck" CHECK ("covers"."status" IN ('pending', 'stored', 'missing', 'failed'))
);
--> statement-breakpoint
CREATE TABLE "editions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"work_id" uuid NOT NULL,
	"isbn13" text,
	"title" text,
	"publisher" text,
	"published_year" smallint,
	"pages" smallint,
	"format" text,
	"language" text NOT NULL,
	"source" text NOT NULL,
	"source_ref" text NOT NULL,
	"fetched_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "editions_isbn13_unique" UNIQUE("isbn13"),
	CONSTRAINT "editions_isbn13_ck" CHECK ("editions"."isbn13" ~ '^97[89][0-9]{10}$')
);
--> statement-breakpoint
CREATE TABLE "import_runs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"kind" text NOT NULL,
	"status" text DEFAULT 'running' NOT NULL,
	"label" text NOT NULL,
	"params" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"jobs_total" integer DEFAULT 0 NOT NULL,
	"jobs_done" integer DEFAULT 0 NOT NULL,
	"seen" integer DEFAULT 0 NOT NULL,
	"added" integer DEFAULT 0 NOT NULL,
	"updated" integer DEFAULT 0 NOT NULL,
	"skipped" integer DEFAULT 0 NOT NULL,
	"failed" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone,
	CONSTRAINT "import_runs_kind_ck" CHECK ("import_runs"."kind" IN ('seed', 'csv', 'isbn')),
	CONSTRAINT "import_runs_status_ck" CHECK ("import_runs"."status" IN ('running', 'done', 'failed'))
);
--> statement-breakpoint
CREATE TABLE "work_authors" (
	"work_id" uuid NOT NULL,
	"author_id" uuid NOT NULL,
	"position" smallint NOT NULL,
	CONSTRAINT "work_authors_work_id_author_id_pk" PRIMARY KEY("work_id","author_id")
);
--> statement-breakpoint
CREATE TABLE "works" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"slug" text NOT NULL,
	"title" text NOT NULL,
	"subtitle" text,
	"kind" text NOT NULL,
	"age_from" smallint NOT NULL,
	"age_to" smallint NOT NULL,
	"age_source" text NOT NULL,
	"language" text NOT NULL,
	"subjects" text[] DEFAULT '{}'::text[] NOT NULL,
	"school_class" smallint,
	"school_subject" text,
	"first_published" smallint,
	"source_popularity" integer DEFAULT 0 NOT NULL,
	"source" text NOT NULL,
	"source_ref" text NOT NULL,
	"source_url" text,
	"raw_key" text,
	"fetched_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "works_slug_unique" UNIQUE("slug"),
	CONSTRAINT "works_age_range_ck" CHECK ("works"."age_from" >= 6 AND "works"."age_to" <= 14 AND "works"."age_from" <= "works"."age_to"),
	CONSTRAINT "works_kind_ck" CHECK ("works"."kind" IN ('fiction', 'picture-book', 'non-fiction', 'textbook', 'poetry', 'comics')),
	CONSTRAINT "works_age_source_ck" CHECK ("works"."age_source" IN ('source', 'rule', 'class')),
	CONSTRAINT "works_class_ck" CHECK ("works"."school_class" BETWEEN 1 AND 9)
);
--> statement-breakpoint
ALTER TABLE "covers" ADD CONSTRAINT "covers_edition_id_editions_id_fk" FOREIGN KEY ("edition_id") REFERENCES "public"."editions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "editions" ADD CONSTRAINT "editions_work_id_works_id_fk" FOREIGN KEY ("work_id") REFERENCES "public"."works"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "work_authors" ADD CONSTRAINT "work_authors_work_id_works_id_fk" FOREIGN KEY ("work_id") REFERENCES "public"."works"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "work_authors" ADD CONSTRAINT "work_authors_author_id_authors_id_fk" FOREIGN KEY ("author_id") REFERENCES "public"."authors"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "editions_source_ref_uq" ON "editions" USING btree ("source","source_ref");--> statement-breakpoint
CREATE INDEX "editions_work_idx" ON "editions" USING btree ("work_id");--> statement-breakpoint
CREATE INDEX "work_authors_author_idx" ON "work_authors" USING btree ("author_id");--> statement-breakpoint
CREATE UNIQUE INDEX "works_source_ref_uq" ON "works" USING btree ("source","source_ref");--> statement-breakpoint
CREATE INDEX "works_age_idx" ON "works" USING btree ("age_from","age_to");--> statement-breakpoint
CREATE INDEX "works_class_idx" ON "works" USING btree ("school_class");