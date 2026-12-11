"""R5: candidates, ranking, variety, and the per-profile lists in the feed build."""

import datetime

import numpy as np
import pandas as pd
import psycopg

from app.eval.profiles import Profile
from app.feeds.build import HybridInputs, build_lists
from app.feeds.profiles import DeclaredProfile, declared_profiles, reading_age
from app.models.blend import popularity
from app.models.hybrid import FEATURES, HybridParams, HybridRecommender, Mix, Signals, diversify
from app.models.profile_recommender import Params, ProfileRecommender
from app.models.store import R5Params

# The API's test pins the same value (apps/api/test/recommendations.test.ts).
KNOWN_KEY = "profile:05a2bb1f8e7a4fb4"


def catalogue() -> pd.DataFrame:
    return pd.DataFrame(
        {
            "work_id": ["pop", "dog", "dog2", "fan", "quiet", "teen", "seen"],
            "title": ["Big Hit", "Dog Days", "More Dogs", "Fan Pick", "Quiet", "Older", "Read"],
            "author_names": ["Ann", "Bo", "Bo", "Cy", "Di", "Ed", "Fay"],
            "subjects": [[], ["Dogs"], ["Dogs"], [], [], [], []],
            "kind": ["fiction"] * 7,
            "age_from": [7, 7, 7, 7, 7, 12, 7],
            "age_to": [11, 11, 11, 11, 11, 14, 11],
            "language": ["en"] * 7,
            "edition_languages": [["en"]] * 7,
            "source_popularity": [1000, 50, 40, 1, 2, 5000, 900],
        }
    )


def vectors() -> np.ndarray:
    v = np.eye(7, 8, dtype=np.float32)
    v[2] = v[1] + 0.01  # "More Dogs" reads almost exactly like "Dog Days"
    return v


def signals(also: dict[str, list[tuple[str, int]]] | None = None) -> Signals:
    indexed = catalogue().set_index("work_id")
    reads = pd.Series(dtype=float)
    base = ProfileRecommender(indexed, popularity(indexed, reads, 0.0), Params(author_cap=2))
    return Signals(base, indexed, reads, also or {}, vectors())


def test_reading_age_matches_the_api_rounding_and_limits() -> None:
    assert reading_age(2017, None, 2026) == 9  # 8 to 9: JavaScript rounds 8.5 up
    assert reading_age(None, 3, 2026) == 9  # class 3: 8 to 9
    assert reading_age(2023, None, 2026) == 6  # too young: kept within 6 to 14
    assert reading_age(None, 9, 2026) == 14


def test_the_profile_key_is_the_one_the_api_computes() -> None:
    profile = DeclaredProfile(9, frozenset({"hi", "en"}), ("space", "animals"))
    assert profile.key == KNOWN_KEY


def test_candidates_keep_ages_skip_read_books_and_take_also_read_neighbours() -> None:
    s = signals({"dog": [("fan", 30)]})  # "dog" is the top book, so the seed
    profile = Profile(9, frozenset({"en"}), (), (), ("animals",), frozenset({"seen"}))
    found = s.candidates(profile, HybridParams(popular=1, per_interest=1, seeds=1, similar=0))
    ids = {s.base.ids[r] for r in found.rows}
    assert "teen" not in ids and "seen" not in ids
    assert {"dog", "fan"} <= ids  # the top book for the interest, and one read with it
    also = found.features[:, FEATURES.index("also_score")]
    assert also[[s.base.ids[r] for r in found.rows].index("fan")] > 0


def test_variety_skips_a_near_copy_and_caps_authors() -> None:
    v = vectors()
    scores = np.array([1.0, 0.9, 0.8])
    picks = [1, 2, 3]  # Dog Days, More Dogs (near copy), Fan Pick
    plain = diversify(scores, v[picks], ["bo", "bo2", "cy"], k=2, mmr_lambda=1.0, author_cap=2)
    varied = diversify(scores, v[picks], ["bo", "bo2", "cy"], k=2, mmr_lambda=0.5, author_cap=2)
    assert plain == [0, 1]
    assert varied == [0, 2]
    capped = diversify(scores, v[picks], ["bo", "bo", "bo"], k=3, mmr_lambda=1.0, author_cap=2)
    assert capped == [0, 1]


def test_the_mix_lifts_books_read_with_the_childs_top_books() -> None:
    s = signals({"pop": [("quiet", 50)]})
    profile = Profile(9, frozenset({"en"}), (), (), (), frozenset())
    params = HybridParams(seeds=1)
    without = HybridRecommender("r2", s, None, params).for_profile(profile, 6)
    lifted = HybridRecommender("mix", s, Mix(1.0, 0.0), params).for_profile(profile, 6)
    assert lifted.index("quiet") < without.index("quiet")
    assert "teen" not in lifted


def test_the_build_writes_one_list_per_declared_profile() -> None:
    profile = DeclaredProfile(9, frozenset({"en"}), ("animals",))
    hybrid = HybridInputs([profile], {}, vectors(), R5Params(mmr_lambda=0.7), None)
    lists = build_lists(catalogue(), pd.Series(dtype=float), Params(), hybrid)
    picked = lists[profile.key]
    assert picked and "teen" not in picked
    assert picked[0] == "dog"  # the ticked interest outweighs plain popularity


def test_the_build_writes_the_experiment_treatment_for_every_age() -> None:
    hybrid = HybridInputs([], {}, vectors(), R5Params(mmr_lambda=0.7), None)
    lists = build_lists(catalogue(), pd.Series(dtype=float), Params(), hybrid)
    # R7's "popular-ranker" experiment: the R5 ranking for an age alone, even with no profiles.
    assert "teen" not in lists["popular-r5:9"]
    assert "teen" in lists["popular-r5:13"]
    assert set(lists["popular-r5:9"]) <= set(lists["popular:9"])


def test_declared_profiles_reads_only_what_parents_declared(database: str) -> None:
    with psycopg.connect(database) as conn:
        account = conn.execute(
            """
            insert into accounts (email, email_key, password_hash, adult_declared_at, terms_version)
            values ('p@example.com', 'p@example.com', 'x', now(), 't') returning id
            """
        ).fetchone()
        assert account is not None
        for nickname, birth_year in (("A", 2017), ("B", 2017), ("C", None)):
            conn.execute(
                """
                insert into child_profiles (account_id, nickname, birth_year, school_class,
                                            languages, interests)
                values (%s, %s, %s, 5, '{en,hi}', '{space,animals}')
                """,
                (account[0], nickname, birth_year),
            )
    found = declared_profiles(database, datetime.date(2026, 6, 1))
    # A and B share one profile (born 2017: age 9); C (class 5: 10 to 11) gets age 11.
    assert len(found) == 2
    assert {p.age for p in found} == {9, 11}
    assert KNOWN_KEY in {p.key for p in found}


def test_declared_languages_come_first_and_unknown_ones_next() -> None:
    frame = catalogue()
    frame.loc[frame["work_id"] == "quiet", "language"] = "hi"  # least popular, but in Hindi
    frame.loc[frame["work_id"] == "fan", "language"] = "und"  # language not on record
    indexed = frame.set_index("work_id")
    reads = pd.Series(dtype=float)
    base = ProfileRecommender(indexed, popularity(indexed, reads, 0.0), Params())
    s = Signals(base, indexed, reads, {}, vectors())
    model = HybridRecommender("r5", s, None, HybridParams(unknown_language_penalty=0.9))

    hindi = model.for_profile(Profile(9, frozenset({"hi"}), (), (), (), frozenset()), 6)
    assert hindi[0] == "quiet"  # the only Hindi book leads
    assert hindi[1] == "fan"  # then the book whose language is unknown
    anything = model.for_profile(Profile(9, frozenset(), (), (), (), frozenset()), 6)
    assert anything[0] == "pop"  # no language declared: plain order, nothing penalised


def test_a_ticked_interest_lifts_matching_books() -> None:
    s = signals()
    profile = Profile(9, frozenset({"en"}), (), (), ("animals",), frozenset())
    plain = HybridRecommender("r5", s, Mix(0, 0), HybridParams()).for_profile(profile, 6)
    boosted = HybridRecommender("r5", s, Mix(0, 0), HybridParams(interest_boost=2.0))
    assert boosted.for_profile(profile, 6)[:2] == ["dog", "dog2"]
    assert plain != [] and "teen" not in plain
