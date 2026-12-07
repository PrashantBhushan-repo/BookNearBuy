"""
The interests a parent can tick (same keys as packages/shared/src/children.ts) and how each one
shows up in a book's subjects, title or kind. Used to boost books, never to track anyone.
"""

import re

INTEREST_PATTERNS: dict[str, re.Pattern[str]] = {
    key: re.compile(pattern, re.IGNORECASE)
    for key, pattern in {
        "adventure": r"\badventur|\bquest\b|\bexplor|\bpirate",
        "funny": r"\bhumou?r|\bfunny\b|\bcomic stories|\bjokes?\b",
        "mystery": r"\bmyster|\bdetective|\bsleuth|\bcrime\b",
        "fantasy": r"\bfantasy\b|\bmagic|\bwizard|\bwitch|\bdragon|\bfair(y|ies)\b",
        "animals": r"\banimal|\bdogs?\b|\bcats?\b|\bhorses?\b|\bwildlife|\bnature\b|\bpets?\b",
        "science": r"\bscien|\bexperiment|\binvent|\btechnolog|\bmachines?\b",
        "space": r"\bspace\b|\bplanet|\bastronom|\bastronaut|\bsolar system|\bstars?\b",
        "history": r"\bhistor|\bbiograph|\bwar\b|\bancient",
        "mythology": r"\bmyth|\blegend|\bfolklore|\bfolk tales|\bfables?\b|\bfairy tales",
        "sports": r"\bsports?\b|\bfootball|\bcricket|\bsoccer|\bbasketball|\bolympic games",
        "poems": r"\bpoetry\b|\bpoems?\b|\brhymes?\b|\bverse\b",
        "comics": r"\bcomics?\b|\bgraphic novel|\bcartoon",
        "olympiads": r"\bolympiad|\bexamination|\bstudy guides?|\bproblems?, exercises",
    }.items()
}

KIND_INTERESTS = {"poetry": "poems", "comics": "comics", "textbook": "olympiads"}


def interests_of(title: str, subjects: list[str], kind: str) -> frozenset[str]:
    """Which of the parent-facing interests a book matches."""
    text = " | ".join([title, *subjects])
    found = {key for key, pattern in INTEREST_PATTERNS.items() if pattern.search(text)}
    if kind in KIND_INTERESTS:
        found.add(KIND_INTERESTS[kind])
    return frozenset(found)
