"""
Prepares the places files the API imports (N1):

  uv run --group places python -m app.places.prepare

reads data/raw/osm/india-latest.osm.pbf (Geofabrik, ODbL) and data/raw/geonames/IN.zip
(GeoNames, CC BY 4.0), and writes data/processed/places/osm-places.ndjson and pincodes.tsv.
Then `pnpm places import` sends both to the API, which queues them for the worker.
"""

import argparse
import time
from pathlib import Path

from app.places.pincodes import read_geonames_zip, write_tsv

ROOT = Path(__file__).resolve().parents[4]
RAW = ROOT / "data" / "raw"
OUT = ROOT / "data" / "processed" / "places"


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--pbf", type=Path, default=RAW / "osm" / "india-latest.osm.pbf")
    parser.add_argument("--geonames", type=Path, default=RAW / "geonames" / "IN.zip")
    args = parser.parse_args()

    started = time.monotonic()
    pincodes = read_geonames_zip(args.geonames)
    write_tsv(pincodes, OUT / "pincodes.tsv")
    print(f"PIN codes: {len(pincodes)} -> {OUT / 'pincodes.tsv'}")

    from app.places.osm_extract import extract_places, write_ndjson  # needs the places group

    places, stats = extract_places(args.pbf)
    write_ndjson(places, OUT / "osm-places.ndjson")
    print(
        f"Places: {stats.places} {stats.by_kind}, skipped {stats.skipped} (unnamed or closed), "
        f"relations {stats.relations} -> {OUT / 'osm-places.ndjson'} "
        f"in {time.monotonic() - started:.0f} s"
    )


if __name__ == "__main__":
    main()
