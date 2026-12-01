-- Search for the catalogue (stage F4).
--
-- unaccent() is marked STABLE because its dictionary could in theory change, and PostgreSQL
-- only allows IMMUTABLE functions in generated columns and indexes. The usual, documented
-- workaround is an IMMUTABLE wrapper that names the dictionary explicitly. If the unaccent
-- rules were ever changed, the search columns would need a rebuild (UPDATE works SET title = title).
CREATE OR REPLACE FUNCTION catalog_unaccent(text) RETURNS text
  LANGUAGE sql IMMUTABLE PARALLEL SAFE STRICT
  AS $$ SELECT public.unaccent('public.unaccent'::regdictionary, $1) $$;
--> statement-breakpoint
-- Lower-case, accent-free "title + authors", for typo-tolerant trigram matching.
CREATE OR REPLACE FUNCTION catalog_search_text(title text, author_names text) RETURNS text
  LANGUAGE sql IMMUTABLE PARALLEL SAFE
  AS $$ SELECT lower(catalog_unaccent(coalesce(title, '') || ' ' || coalesce(author_names, ''))) $$;
--> statement-breakpoint
-- Words weighted by where they appear: title A, authors B, subjects C. The "simple"
-- configuration does no English stemming, so Hindi and other scripts are indexed as written.
CREATE OR REPLACE FUNCTION catalog_search_document(title text, author_names text, subjects text[])
  RETURNS tsvector
  LANGUAGE sql IMMUTABLE PARALLEL SAFE
  AS $$
    SELECT setweight(to_tsvector('simple', catalog_unaccent(coalesce(title, ''))), 'A')
        || setweight(to_tsvector('simple', catalog_unaccent(coalesce(author_names, ''))), 'B')
        || setweight(to_tsvector('simple', catalog_unaccent(coalesce(array_to_string(subjects, ' '), ''))), 'C')
  $$;
--> statement-breakpoint
ALTER TABLE "works" ADD COLUMN "author_names" text DEFAULT '' NOT NULL;--> statement-breakpoint
-- Fill author names for books imported before this migration.
UPDATE "works" w SET "author_names" = coalesce((
  SELECT string_agg(a.name, ', ' ORDER BY wa.position)
  FROM work_authors wa JOIN authors a ON a.id = wa.author_id
  WHERE wa.work_id = w.id
), '');--> statement-breakpoint
ALTER TABLE "works" ADD COLUMN "search_document" "tsvector" GENERATED ALWAYS AS (catalog_search_document(title, author_names, subjects)) STORED;--> statement-breakpoint
ALTER TABLE "works" ADD COLUMN "search_text" text GENERATED ALWAYS AS (catalog_search_text(title, author_names)) STORED;--> statement-breakpoint
CREATE INDEX "works_search_document_idx" ON "works" USING gin ("search_document");--> statement-breakpoint
CREATE INDEX "works_search_text_trgm_idx" ON "works" USING gin ("search_text" gin_trgm_ops);
