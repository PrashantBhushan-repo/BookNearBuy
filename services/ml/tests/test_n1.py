"""N1: OpenStreetMap tags to places, and GeoNames rows to PIN codes."""

from datetime import UTC, datetime

from app.places.osm_tags import kind_of, place_from_tags
from app.places.pincodes import read_geonames


def test_libraries_bookshops_and_used_book_stalls_are_recognised() -> None:
    assert kind_of({"amenity": "library"}) == "library"
    assert kind_of({"shop": "books"}) == "bookstore"
    assert kind_of({"shop": "books", "second_hand": "yes"}) == "bookstore"
    assert kind_of({"shop": "books", "second_hand": "only"}) == "stall"


def test_private_libraries_and_other_shops_are_left_out() -> None:
    assert kind_of({"amenity": "library", "access": "private"}) is None
    assert kind_of({"shop": "stationery"}) is None
    assert kind_of({"amenity": "public_bookcase"}) is None


def test_a_bookshop_keeps_its_address_contacts_and_edit_time() -> None:
    place = place_from_tags(
        "node/42",
        {
            "shop": "books",
            "name": "Rajhans Book Depot",
            "addr:housenumber": "12",
            "addr:street": "Central Avenue",
            "addr:suburb": "Sitabuldi",
            "addr:city": "Nagpur",
            "addr:postcode": "440 012",
            "phone": "+91 712 255 0000;+91 98220 00000",
            "website": "rajhans.example.in",
            "opening_hours": "Mo-Sa 10:00-20:30",
        },
        21.1461234567,
        79.0831234567,
        datetime(2025, 3, 4, 5, 6, 7, tzinfo=UTC),
    )
    assert place == {
        "source": "osm",
        "sourceRef": "node/42",
        "name": "Rajhans Book Depot",
        "kind": "bookstore",
        "lat": 21.146123,
        "lng": 79.083123,
        "address": "12 Central Avenue",
        "area": "Sitabuldi",
        "city": "Nagpur",
        "state": None,
        "pincode": "440012",
        "phone": "+91 712 255 0000",
        "website": "https://rajhans.example.in",
        "openingHours": "Mo-Sa 10:00-20:30",
        "sourceUpdatedAt": "2025-03-04T05:06:07Z",
    }


def test_unnamed_places_bad_pin_codes_and_unsafe_links_are_dropped() -> None:
    assert place_from_tags("node/1", {"shop": "books"}, 21.1, 79.1) is None
    place = place_from_tags(
        "way/2",
        {
            "amenity": "library",
            "name:en": "Ward Library",
            "addr:postcode": "44001",
            "website": "javascript:alert(1)",
        },
        21.1,
        79.1,
        datetime(1970, 1, 1, tzinfo=UTC),
    )
    assert place is not None
    assert place["name"] == "Ward Library"
    assert place["pincode"] is None
    assert place["website"] is None
    assert place["sourceUpdatedAt"] is None  # no edit time in the file


def test_pin_codes_are_averaged_over_their_post_offices() -> None:
    rows = [
        "IN\t440012\tSitabuldi\tMaharashtra\t16\tNagpur\t\t\t\t21.14\t79.08\t1",
        "IN\t440012\tNagpur GPO\tMaharashtra\t16\tNagpur\t\t\t\t21.16\t79.10\t1",
        "IN\t110001\tConnaught Place\tDelhi\t07\tNew Delhi\t\t\t\t28.63\t77.22\t1",
        "IN\t12345\tBroken\tNowhere\t00\t\t\t\t\t1\t1\t1",
    ]
    found = read_geonames("\n".join(rows))
    assert [p["pincode"] for p in found] == ["110001", "440012"]
    nagpur = found[1]
    assert nagpur["place"] == "Sitabuldi"
    assert nagpur["district"] == "Nagpur"
    assert (nagpur["lat"], nagpur["lng"]) == (21.15, 79.09)
