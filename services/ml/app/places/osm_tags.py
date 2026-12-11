"""
From OpenStreetMap tags to a BookNearBuy place. Pure functions, so they are tested without the
1.7 GB India extract. Which OSM features count:

  amenity=library                 library (not when access=private or access=no)
  shop=books                      bookshop
  shop=books + second_hand=only   book stall (used books only)

Unnamed features are skipped: a family cannot look for a shop without a name.
"""

import re
from collections.abc import Mapping
from datetime import UTC, datetime
from typing import TypedDict


class Place(TypedDict):
    source: str
    sourceRef: str
    name: str
    kind: str
    lat: float | None
    lng: float | None
    address: str | None
    area: str | None
    city: str | None
    state: str | None
    pincode: str | None
    phone: str | None
    website: str | None
    openingHours: str | None
    sourceUpdatedAt: str | None


PINCODE = re.compile(r"^[1-9]\d{5}$")
CLOSED_ACCESS = {"private", "no"}


def kind_of(tags: Mapping[str, str]) -> str | None:
    if tags.get("amenity") == "library":
        return None if tags.get("access") in CLOSED_ACCESS else "library"
    if tags.get("shop") == "books":
        return "stall" if tags.get("second_hand") == "only" else "bookstore"
    return None


def _clean(value: str | None, limit: int) -> str | None:
    value = (value or "").strip()
    return value[:limit] if value else None


def _first(value: str | None) -> str | None:
    """OSM separates several values with ';' (two phone numbers): keep the first."""
    return value.split(";")[0].strip() or None if value else None


def _website(value: str | None) -> str | None:
    """Only http(s) addresses, so a link on our pages can never run script."""
    value = _first(value)
    if not value:
        return None
    if not re.match(r"^https?://", value, re.I):
        value = "https://" + value if re.match(r"^[\w.-]+\.[a-z]{2,}(/|$)", value, re.I) else ""
    return value[:400] or None


def _address(tags: Mapping[str, str]) -> str | None:
    if full := tags.get("addr:full"):
        return _clean(full, 400)
    street = " ".join(p for p in (tags.get("addr:housenumber"), tags.get("addr:street")) if p)
    parts = [street, tags.get("addr:place")]
    return _clean(", ".join(p for p in parts if p), 400)


def _timestamp(value: datetime | None) -> str | None:
    if value is None or value.year < 2005:  # OSM began in 2004; 1970 means "not in the file"
        return None
    return value.astimezone(UTC).strftime("%Y-%m-%dT%H:%M:%SZ")


def place_from_tags(
    ref: str,
    tags: Mapping[str, str],
    lat: float | None,
    lng: float | None,
    updated: datetime | None = None,
) -> Place | None:
    kind = kind_of(tags)
    name = _clean(tags.get("name") or tags.get("name:en"), 200)
    if kind is None or name is None:
        return None
    pincode = (tags.get("addr:postcode") or "").replace(" ", "")
    return Place(
        source="osm",
        sourceRef=ref,
        name=name,
        kind=kind,
        lat=round(lat, 6) if lat is not None else None,
        lng=round(lng, 6) if lng is not None else None,
        address=_address(tags),
        area=_clean(
            tags.get("addr:suburb") or tags.get("addr:neighbourhood") or tags.get("addr:quarter"),
            120,
        ),
        city=_clean(tags.get("addr:city"), 120),
        state=_clean(tags.get("addr:state"), 120),
        pincode=pincode if PINCODE.match(pincode) else None,
        phone=_clean(_first(tags.get("phone") or tags.get("contact:phone")), 80),
        website=_website(tags.get("website") or tags.get("contact:website")),
        openingHours=_clean(tags.get("opening_hours"), 400),
        sourceUpdatedAt=_timestamp(updated),
    )
