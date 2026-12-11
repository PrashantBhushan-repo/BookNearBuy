CREATE TABLE "experiment_daily" (
	"day" date NOT NULL,
	"experiment" text NOT NULL,
	"variant" text NOT NULL,
	"impressions" integer DEFAULT 0 NOT NULL,
	"clicks" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "experiment_daily_day_experiment_variant_pk" PRIMARY KEY("day","experiment","variant")
);
