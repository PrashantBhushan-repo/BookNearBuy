"""
Reads an OpenStreetMap extract (.osm.pbf) and writes one JSON place per line.

Two passes keep memory small. The first keeps only libraries and bookshops (filtered in C++ by
pyosmium): nodes have their location already; buildings (ways) list their node ids. The second
reads just those nodes' locations, and a building's point is the average of its corners.
Relations (large multipolygons) are counted and skipped.
"""

import json
from dataclasses import dataclass, field
from datetime import datetime
from pathlib import Path

import osmium
import osmium.filter

from app.places.osm_tags import Place, place_from_tags

WANTED = (("amenity", "library"), ("shop", "books"))


@dataclass
class WayDraft:
    ref: str
    tags: dict[str, str]
    nodes: list[int]
    updated: datetime | None


@dataclass
class ExtractStats:
    places: int = 0
    skipped: int = 0
    relations: int = 0
    by_kind: dict[str, int] = field(default_factory=dict)


def extract_places(pbf: Path) -> tuple[list[Place], ExtractStats]:
    stats = ExtractStats()
    places: list[Place] = []
    ways: list[WayDraft] = []

    for obj in osmium.FileProcessor(str(pbf)).with_filter(osmium.filter.TagFilter(*WANTED)):
        if isinstance(obj, osmium.osm.Node):
            tags = {t.k: t.v for t in obj.tags}
            loc = obj.location
            place = place_from_tags(f"node/{obj.id}", tags, loc.lat, loc.lon, obj.timestamp)
            if place:
                places.append(place)
            else:
                stats.skipped += 1
        elif isinstance(obj, osmium.osm.Way):
            tags = {t.k: t.v for t in obj.tags}
            ways.append(WayDraft(f"way/{obj.id}", tags, [n.ref for n in obj.nodes], obj.timestamp))
        else:
            stats.relations += 1

    needed = {n for way in ways for n in way.nodes}
    corners: dict[int, tuple[float, float]] = {}
    if needed:
        nodes = osmium.FileProcessor(str(pbf), osmium.osm.NODE).with_filter(
            osmium.filter.IdFilter(needed)
        )
        for node in nodes:
            if isinstance(node, osmium.osm.Node):
                corners[node.id] = (node.location.lat, node.location.lon)

    for way in ways:
        points = [corners[n] for n in way.nodes if n in corners]
        if not points:
            stats.skipped += 1
            continue
        lat = sum(p[0] for p in points) / len(points)
        lng = sum(p[1] for p in points) / len(points)
        place = place_from_tags(way.ref, way.tags, lat, lng, way.updated)
        if place:
            places.append(place)
        else:
            stats.skipped += 1

    stats.places = len(places)
    for place in places:
        stats.by_kind[place["kind"]] = stats.by_kind.get(place["kind"], 0) + 1
    return places, stats


def write_ndjson(places: list[Place], path: Path) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("w", encoding="utf-8", newline="\n") as out:
        for place in sorted(places, key=lambda p: p["sourceRef"]):
            out.write(json.dumps(place, ensure_ascii=False) + "\n")
