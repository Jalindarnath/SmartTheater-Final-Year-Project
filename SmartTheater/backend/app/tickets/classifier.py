"""
Calibrated LinearSVC ticket classifier (TF-IDF + Platt scaling via CalibratedClassifierCV).
Trained on app/ml/data/smarttheater_tickets_6cat.csv with stratified 80/20 split (seed=42).
Supports versioned artifacts, retraining with FeedbackLog, and promotion gating.
"""

from __future__ import annotations

import csv
from dataclasses import dataclass
from datetime import datetime, timezone
import json
import logging
from pathlib import Path
from typing import Any, Optional

import joblib
import numpy as np
from sklearn.calibration import CalibratedClassifierCV
from sklearn.feature_extraction.text import TfidfVectorizer
from sklearn.metrics import accuracy_score, classification_report, confusion_matrix, f1_score
from sklearn.model_selection import train_test_split
from sklearn.pipeline import Pipeline
from sklearn.preprocessing import LabelEncoder
from sklearn.svm import LinearSVC

from app.core.config import settings
from app.tickets.preprocessing import run as preprocess_run

logger = logging.getLogger(__name__)

CSV_DATASET_PATH = Path(__file__).resolve().parent.parent / "ml" / "data" / "smarttheater_tickets_6cat.csv"
ARTIFACTS_DIR = settings.ML_MODEL_DIR
CURRENT_SYMLINK_META = ARTIFACTS_DIR / "current_model.json"

_pipeline: Any = None
_label_encoder: Any = None
_model_version: str = settings.ML_MODEL_VERSION
_model_loaded: bool = False
_load_error: Optional[str] = None


class ModelNotLoadedError(RuntimeError):
    """Raised when the SVM ticket classifier artifacts are not loaded."""


@dataclass
class ClassificationResult:
    category: str
    confidence: float
    all_scores: dict[str, float]
    model_version: str


def _build_pipeline() -> Pipeline:
    return Pipeline([
        (
            "tfidf",
            TfidfVectorizer(
                ngram_range=(1, 2),
                sublinear_tf=True,
                min_df=2,
                token_pattern=r"(?u)\[[A-Z_]+\]|[a-z0-9]+",
            ),
        ),
        (
            "clf",
            CalibratedClassifierCV(
                estimator=LinearSVC(C=1.0, class_weight="balanced", random_state=42),
                method="sigmoid",
                cv=5,
            ),
        ),
    ])


def _load_csv_examples(csv_path: Path = CSV_DATASET_PATH) -> tuple[list[str], list[str]]:
    texts: list[str] = []
    labels: list[str] = []
    with open(csv_path, newline="", encoding="utf-8") as f:
        for row in csv.DictReader(f):
            cleaned = preprocess_run(row.get("description", ""), subject=row.get("subject", ""))
            texts.append(cleaned)
            labels.append(row["category"].strip())
    return texts, labels


def train_model(
    *,
    csv_path: Path = CSV_DATASET_PATH,
    extra_examples: Optional[list[tuple[str, str]]] = None,
    version_tag: Optional[str] = None,
    promote_if_better: bool = False,
) -> dict[str, Any]:
    """
    Train TF-IDF + Calibrated LinearSVC on stratified 80/20 split.
    Saves versioned artifacts and metrics. When promote_if_better=True, promotes
    the new version to active ONLY if its held-out accuracy >= current active accuracy.
    """
    ARTIFACTS_DIR.mkdir(parents=True, exist_ok=True)
    texts, labels = _load_csv_examples(csv_path)
    if extra_examples:
        for raw_txt, cat in extra_examples:
            texts.append(preprocess_run(raw_txt))
            labels.append(cat)

    le = LabelEncoder()
    y = le.fit_transform(labels)

    X_train, X_test, y_train, y_test = train_test_split(
        texts, y, test_size=0.2, random_state=42, stratify=y
    )

    pipeline = _build_pipeline()
    pipeline.fit(X_train, y_train)

    proba = pipeline.predict_proba(X_test)
    y_pred = np.argmax(proba, axis=1)
    max_conf = np.max(proba, axis=1)

    accuracy = float(accuracy_score(y_test, y_pred))
    macro_f1 = float(f1_score(y_test, y_pred, average="macro"))
    share_ge_75 = float(np.mean(max_conf >= 0.75))
    report_str = classification_report(y_test, y_pred, target_names=le.classes_)
    cm = confusion_matrix(y_test, y_pred)

    version = version_tag or f"svm-platt-{datetime.now(timezone.utc).strftime('%Y%m%d%H%M%S')}"
    ver_dir = ARTIFACTS_DIR / "versions" / version
    ver_dir.mkdir(parents=True, exist_ok=True)

    joblib.dump(pipeline, ver_dir / "ticket_classifier_pipeline.joblib")
    joblib.dump(le, ver_dir / "label_encoder.joblib")

    metrics = {
        "model_version": version,
        "dataset_rows": len(texts),
        "train_rows": len(X_train),
        "test_rows": len(X_test),
        "categories": list(le.classes_),
        "accuracy": round(accuracy, 4),
        "macro_f1": round(macro_f1, 4),
        "share_confidence_ge_075": round(share_ge_75, 4),
        "trained_at": datetime.now(timezone.utc).isoformat(),
    }
    (ver_dir / "metrics.json").write_text(json.dumps(metrics, indent=2), encoding="utf-8")
    (ver_dir / "classification_report.txt").write_text(report_str, encoding="utf-8")
    (ver_dir / "confusion_matrix.txt").write_text(str(cm) + "\n", encoding="utf-8")

    # Promotion gate check
    current_acc = -1.0
    if CURRENT_SYMLINK_META.exists():
        try:
            cur = json.loads(CURRENT_SYMLINK_META.read_text(encoding="utf-8"))
            current_acc = float(cur.get("accuracy", -1.0))
        except Exception:
            current_acc = -1.0

    promoted = True
    if promote_if_better and current_acc >= 0.0 and accuracy < current_acc:
        promoted = False

    if promoted:
        joblib.dump(pipeline, ARTIFACTS_DIR / "ticket_classifier_pipeline.joblib")
        joblib.dump(le, ARTIFACTS_DIR / "label_encoder.joblib")
        (ARTIFACTS_DIR / "metrics.json").write_text(json.dumps(metrics, indent=2), encoding="utf-8")
        (ARTIFACTS_DIR / "classification_report.txt").write_text(report_str, encoding="utf-8")
        (ARTIFACTS_DIR / "confusion_matrix.txt").write_text(str(cm) + "\n", encoding="utf-8")
        CURRENT_SYMLINK_META.write_text(json.dumps(metrics, indent=2), encoding="utf-8")
        load_model()

    metrics["promoted"] = promoted
    metrics["previous_accuracy"] = current_acc if current_acc >= 0.0 else None
    return metrics


def load_model() -> bool:
    global _pipeline, _label_encoder, _model_version, _model_loaded, _load_error
    pipe_path = ARTIFACTS_DIR / "ticket_classifier_pipeline.joblib"
    le_path = ARTIFACTS_DIR / "label_encoder.joblib"
    if not pipe_path.exists() or not le_path.exists():
        _model_loaded = False
        _load_error = "SVM ticket classifier artifacts not found. Run `python -m app.cli train`."
        return False
    try:
        _pipeline = joblib.load(pipe_path)
        _label_encoder = joblib.load(le_path)
        if CURRENT_SYMLINK_META.exists():
            meta = json.loads(CURRENT_SYMLINK_META.read_text(encoding="utf-8"))
            _model_version = meta.get("model_version", settings.ML_MODEL_VERSION)
        _model_loaded = True
        _load_error = None
        return True
    except Exception as exc:
        _model_loaded = False
        _load_error = f"Failed loading SVM classifier: {exc}"
        return False


def get_current_metrics() -> dict[str, Any]:
    metrics_path = ARTIFACTS_DIR / "metrics.json"
    if metrics_path.exists():
        return json.loads(metrics_path.read_text(encoding="utf-8"))
    return {"model_version": _model_version, "accuracy": None}


def is_model_loaded() -> bool:
    return _model_loaded


def get_model_version() -> str:
    return _model_version


def predict_preprocessed(clean_text: str) -> ClassificationResult:
    """Predict category and calibrated probability from preprocessed (PII-masked) text."""
    if not _model_loaded or _pipeline is None or _label_encoder is None:
        raise ModelNotLoadedError(_load_error or "Ticket classifier not loaded.")

    if not clean_text.strip():
        return ClassificationResult(
            category="Technical Issues",
            confidence=0.0,
            all_scores={},
            model_version=_model_version,
        )

    proba = _pipeline.predict_proba([clean_text])[0]
    best_idx = int(np.argmax(proba))
    category = str(_label_encoder.inverse_transform([best_idx])[0])
    confidence = round(float(proba[best_idx]), 4)
    all_scores = {
        str(_label_encoder.inverse_transform([i])[0]): round(float(p), 4)
        for i, p in enumerate(proba)
    }
    return ClassificationResult(
        category=category,
        confidence=confidence,
        all_scores=all_scores,
        model_version=_model_version,
    )

