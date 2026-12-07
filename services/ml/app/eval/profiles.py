"""
Turns a reader's training books into the kind of profile a parent fills in on BookNearBuy:
an age, languages and a few interests. Recommenders for a child's home page get only this, never
the reading history, because in production we do not keep one (DPDP Act section 9(3)).
"""

from collections import Counter
from dataclasses import dataclass, field

import pandas as pd

from app.models.interests import interests_of


@dataclass(frozen=True)
class Profile:
    age: int
    languages: frozenset[str]
    interests: tuple[str, ...]
    kinds: tuple[str, ...]
    # The parent-facing interests (children.ts keys) a parent of this reader would likely tick.
    declared: tuple[str, ...] = ()
    # Books the reader already has: never recommended again.
    seen: frozenset[str] = field(default_factory=frozenset)


GENERIC_SUBJECTS = {
    "fiction",
    "juvenile fiction",
    "juvenile literature",
    "children's fiction",
    "children's stories",
    "young adult fiction",
    "accessible book",
    "protected daisy",
    "in library",
    "open library staff picks",
}


def profile_of(train_items: list[str], catalogue: pd.DataFrame) -> Profile:
    """Catalogue must be indexed by work_id."""
    rows = catalogue.loc[train_items]
    middles = ((rows["age_from"] + rows["age_to"]) / 2).round()
    subjects: Counter[str] = Counter()
    for values in rows["subjects"]:
        subjects.update(s.lower() for s in values if s.lower() not in GENERIC_SUBJECTS)
    kinds = Counter(rows["kind"])
    declared: Counter[str] = Counter()
    for title, subs, kind in zip(rows["title"], rows["subjects"], rows["kind"], strict=True):
        declared.update(interests_of(str(title), [str(s) for s in subs], str(kind)))
    return Profile(
        age=int(middles.median()),
        languages=frozenset(rows["language"]),
        interests=tuple(s for s, _ in subjects.most_common(3)),
        kinds=tuple(kind for kind, _ in kinds.most_common(2)),
        declared=tuple(key for key, _ in declared.most_common(3)),
        seen=frozenset(train_items),
    )
