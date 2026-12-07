"""
Book embeddings: a book's text turned into 384 numbers, so that books about the same things are
close together, whatever language they are written in.

The text is what we know about a book: title, subtitle, authors, kind and subject tags (our books
have no descriptions yet). The model is intfloat/multilingual-e5-small (MIT licence, about 100
languages). It runs only in background jobs, never during a user request.
"""

import hashlib
import importlib
import re
from collections.abc import Iterable, Sequence
from typing import Any, Protocol

import numpy as np
import numpy.typing as npt

MODEL_NAME = "intfloat/multilingual-e5-small"
DIMENSIONS = 384
# e5 models expect a prefix. "query: " on both sides suits symmetric tasks such as
# "books like this one" (see the model card).
PREFIX = "query: "

Matrix = npt.NDArray[np.float32]


class Encoder(Protocol):
    name: str
    dimensions: int

    def encode(self, texts: Sequence[str]) -> Matrix:
        """One row per text, each of length 1 (L2-normalised), so a dot product is a cosine."""
        ...


def book_text(
    title: str, subtitle: str | None, authors: str, kind: str, subjects: Iterable[str]
) -> str:
    """The text we embed for one book. Kept short: the model reads at most 512 tokens."""
    parts = [title.strip()]
    if subtitle and subtitle.strip():
        parts.append(subtitle.strip())
    if authors.strip():
        parts.append(f"by {authors.strip()}")
    parts.append(kind.replace("-", " "))
    tags = [s.strip() for s in subjects if s and s.strip()]
    if tags:
        parts.append("about " + ", ".join(tags[:25]))
    return ". ".join(parts)


def text_hash(text: str, model: str) -> str:
    """Changes when the text or the model changes: then the book is embedded again."""
    return hashlib.sha256(f"{model}\n{text}".encode()).hexdigest()[:32]


class SentenceEncoder:
    """The real model, loaded on first use (about 470 MB, cached by Hugging Face)."""

    def __init__(self, model_name: str = MODEL_NAME, batch_size: int = 64) -> None:
        self.name = model_name
        self.dimensions = DIMENSIONS
        self.batch_size = batch_size
        self._model: Any = None

    def encode(self, texts: Sequence[str]) -> Matrix:
        if self._model is None:
            # Imported here: sentence-transformers (and PyTorch) are an optional install,
            # `uv sync --group embed`. Tests and CI use HashingEncoder instead.
            module = importlib.import_module("sentence_transformers")
            self._model = module.SentenceTransformer(self.name, device="cpu")
        vectors = self._model.encode(
            [PREFIX + t for t in texts],
            batch_size=self.batch_size,
            normalize_embeddings=True,
            convert_to_numpy=True,
            show_progress_bar=False,
        )
        return np.asarray(vectors, dtype=np.float32)


_WORD = re.compile(r"\w+", re.UNICODE)


class HashingEncoder:
    """
    A tiny stand-in for tests: each word is hashed to a position, so texts sharing words are
    close. Deterministic and instant; it knows nothing about meaning.
    """

    def __init__(self, dimensions: int = DIMENSIONS) -> None:
        self.name = "hashing-test-encoder"
        self.dimensions = dimensions

    def encode(self, texts: Sequence[str]) -> Matrix:
        out = np.zeros((len(texts), self.dimensions), dtype=np.float32)
        for row, text in enumerate(texts):
            for word in _WORD.findall(text.lower()):
                digest = hashlib.blake2b(word.encode(), digest_size=4).digest()
                out[row, int.from_bytes(digest, "little") % self.dimensions] += 1.0
        norms = np.linalg.norm(out, axis=1, keepdims=True)
        return (out / np.where(norms == 0, 1.0, norms)).astype(np.float32)
