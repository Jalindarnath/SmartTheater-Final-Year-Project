"""
Pluggable local embedding service (sentence-transformers all-MiniLM-L6-v2)
with mandatory PII masking before embedding.
"""

from __future__ import annotations

import logging
import math
from typing import Callable, Optional

from app.core.config import settings
from app.services.pii_service import mask_pii

logger = logging.getLogger(__name__)

_embedder_fn: Optional[Callable[[str], list[float]]] = None
_st_model = None
_st_load_attempted = False


class EmbeddingUnavailableError(RuntimeError):
    """Raised when no local embedding model is available for semantic search."""


def set_embedder(fn: Optional[Callable[[str], list[float]]]) -> None:
    """Inject a custom embedder function (useful for tests or alternate models)."""
    global _embedder_fn
    _embedder_fn = fn


def _load_sentence_transformer():
    global _st_model, _st_load_attempted
    if _st_load_attempted:
        return _st_model
    _st_load_attempted = True
    try:
        from sentence_transformers import SentenceTransformer

        _st_model = SentenceTransformer(settings.EMBEDDING_MODEL_NAME)
        return _st_model
    except Exception as exc:
        logger.info("sentence-transformers unavailable (%s); semantic search will return 503.", exc)
        _st_model = None
        return None


def is_embedder_available() -> bool:
    if _embedder_fn is not None:
        return True
    return _load_sentence_transformer() is not None


def embed_text(raw_text: str) -> list[float]:
    """Mask PII first, then generate a normalized embedding vector."""
    clean = mask_pii(raw_text or "")
    if _embedder_fn is not None:
        return _embedder_fn(clean)

    model = _load_sentence_transformer()
    if model is None:
        raise EmbeddingUnavailableError(
            "Semantic search is currently unavailable because the local embedding model is not loaded."
        )
    vec = model.encode(clean, normalize_embeddings=True)
    return [float(x) for x in vec]


def cosine_similarity(a: list[float], b: list[float]) -> float:
    """Compute cosine similarity between two equal-length vectors."""
    if not a or not b or len(a) != len(b):
        return 0.0
    dot = sum(x * y for x, y in zip(a, b))
    na = math.sqrt(sum(x * x for x in a))
    nb = math.sqrt(sum(y * y for y in b))
    if na == 0.0 or nb == 0.0:
        return 0.0
    return dot / (na * nb)

