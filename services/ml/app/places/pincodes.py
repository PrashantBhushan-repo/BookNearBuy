"""
GeoNames postal codes for India (IN.zip, CC BY 4.0) to one row per PIN code. GeoNames has one
row per post office; a PIN code's point is the average of its offices, and its place name is
the first office's name.
"""

import csv
import io
import zipfile
from pathlib import Path
from typing import TypedDict

from app.places.osm_tags import PINCODE


class Pincode(TypedDict):
    pincode: str
    place: str
    district: str | None
    state: str | None
    lat: float
    lng: float


def read_geonames(text: str) -> list[Pincode]:
    """Columns: country, postal code, place, state, state code, district, ..., lat, lng."""
    groups: dict[str, list[list[str]]] = {}
    for row in csv.reader(io.StringIO(text), delimiter="\t"):
        if len(row) < 11 or not PINCODE.match(row[1]) or not row[9] or not row[10]:
            continue
        groups.setdefault(row[1], []).append(row)
    pincodes: list[Pincode] = []
    for code, rows in sorted(groups.items()):
        first = rows[0]
        pincodes.append(
            Pincode(
                pincode=code,
                place=first[2].strip()[:120],
                district=first[5].strip()[:120] or None,
                state=first[3].strip()[:120] or None,
                lat=round(sum(float(r[9]) for r in rows) / len(rows), 5),
                lng=round(sum(float(r[10]) for r in rows) / len(rows), 5),
            )
        )
    return pincodes


def read_geonames_zip(path: Path) -> list[Pincode]:
    with zipfile.ZipFile(path) as archive:
        return read_geonames(archive.read("IN.txt").decode("utf-8"))


def write_tsv(pincodes: list[Pincode], path: Path) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("w", encoding="utf-8", newline="\n") as out:
        for p in pincodes:
            fields = [p["pincode"], p["place"], p["district"] or "", p["state"] or ""]
            out.write("\t".join([*fields, str(p["lat"]), str(p["lng"])]) + "\n")
