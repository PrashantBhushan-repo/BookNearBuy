# PostgreSQL 16 with PostGIS (from the base image), plus pgvector.
# pg_trgm and unaccent ship with PostgreSQL itself.
# Needs a Debian 13 based tag: the Debian 11 images (16-3.5) can no longer apt-get from PGDG.
FROM postgis/postgis:16-3.6

RUN apt-get update \
  && apt-get install -y --no-install-recommends postgresql-16-pgvector \
  && rm -rf /var/lib/apt/lists/*
