"""
SmartTheater Backend CLI:
  python -m app.cli train          Train & save the calibrated LinearSVC ticket classifier
  python -m app.cli demo           Print preprocessing trace table for 5 sample raw tickets
  python -m app.cli create-admin   Create an initial Administrator account in the database
"""

from __future__ import annotations

import argparse
import json
import sys

from app.core.security import hash_password
from app.db.session import SessionLocal
from app.models.user import User, UserRole
from app.tickets.classifier import (
    ARTIFACTS_DIR,
    is_model_loaded,
    load_model,
    predict_preprocessed,
    train_model,
)
from app.tickets.pii import mask_pii
from app.tickets.preprocessing import run as preprocess_run
from app.tickets.rules import evaluate_ticket_rules

DEMO_SAMPLES = [
    {
        "subject": "Double payment via UPI",
        "description": "Hi!! I paid Rs 650 twice from rahul.sharma@okaxis and my email rahul99@gmail.com plz refunddd urgentlyyyyy!!",
    },
    {
        "subject": "Card charged no ticket",
        "description": "Call me at +91 9876543210, my card 4532 1234 5678 9010 got debited for ST-261016-0842 but seat confirmation didn't show uppp!",
    },
    {
        "subject": "Seat broken screen blurred",
        "description": "Bhai screen 2 me A5 seat tooti hui hai aur screen blurry dikh rahi h, plz fixx before show!!",
    },
    {
        "subject": "Promo code not working",
        "description": "WELCOME20 coupon code won't apply on my booking, it says invalid codeeee :(",
    },
    {
        "subject": "Smoking and sparks near exit",
        "description": "Urgent!! Sparks coming from exit door corridor and dhuan inside hall 3, exit door is blocked!",
    },
]


def cmd_train(_args: argparse.Namespace) -> int:
    metrics = train_model()
    print("=== Ticket Classifier Training Complete ===")
    print(json.dumps(metrics, indent=2))
    report_path = ARTIFACTS_DIR / "classification_report.txt"
    if report_path.exists():
        print("\nClassification Report:")
        print(report_path.read_text(encoding="utf-8"))
    return 0


def cmd_demo(_args: argparse.Namespace) -> int:
    if not is_model_loaded():
        load_model()

    print("=== SmartTheater Ticket Preprocessing & Triage Demo ===")
    for idx, sample in enumerate(DEMO_SAMPLES, start=1):
        raw_full = f"{sample['subject']} | {sample['description']}"
        masked = mask_pii(sample["description"])
        clean, steps = preprocess_run(masked, subject=mask_pii(sample["subject"]), trace=True)
        print(f"\n[{idx}] Subject: {sample['subject']}")
        print(f"  RAW       : {raw_full}")
        print(f"  PII-MASKED: {masked}")
        print(f"  CLEAN     : {clean}")
        print("  STEPS     :")
        for st in steps:
            print(f"    - {st['step']}. {st['name']}: {st['output']}")
        if is_model_loaded():
            pred = predict_preprocessed(clean)
            rules = evaluate_ticket_rules(
                raw_text=masked,
                predicted_category=pred.category,
                confidence=pred.confidence,
            )
            print(
                f"  PREDICTED : {pred.category} ({pred.confidence:.4f}) -> "
                f"{rules['status']} | {rules['priority']} | {rules['department']}"
            )
    return 0


def cmd_create_admin(args: argparse.Namespace) -> int:
    db = SessionLocal()
    try:
        existing = db.query(User).filter(User.email == args.email.lower()).first()
        if existing:
            existing.role = UserRole.admin
            existing.password_hash = hash_password(args.password)
            existing.full_name = args.name
            existing.is_active = True
            db.commit()
            print(f"Updated existing user '{existing.email}' to Administrator.")
            return 0
        user = User(
            full_name=args.name,
            email=args.email.lower(),
            password_hash=hash_password(args.password),
            role=UserRole.admin,
            is_active=True,
        )
        db.add(user)
        db.commit()
        print(f"Created Administrator '{user.email}' (id={user.id}).")
        return 0
    finally:
        db.close()


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="python -m app.cli", description="SmartTheater Backend CLI")
    sub = parser.add_subparsers(dest="command", required=True)

    p_train = sub.add_parser("train", help="Train and save calibrated LinearSVC ticket classifier")
    p_train.set_defaults(func=cmd_train)

    p_demo = sub.add_parser("demo", help="Print preprocessing trace for 5 sample raw tickets")
    p_demo.set_defaults(func=cmd_demo)

    p_admin = sub.add_parser("create-admin", help="Create or update an Administrator user")
    p_admin.add_argument("--email", required=True)
    p_admin.add_argument("--password", required=True)
    p_admin.add_argument("--name", default="Platform Administrator")
    p_admin.set_defaults(func=cmd_create_admin)

    args = parser.parse_args(argv)
    return int(args.func(args))


if __name__ == "__main__":
    sys.exit(main())
