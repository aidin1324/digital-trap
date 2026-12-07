"""SQLite storage and SHA-256 tamper-evident audit chain for Digital Trap."""

import hashlib
import sqlite3
from contextlib import closing
from pathlib import Path
from time import time

SCHEMA_PATH = Path(__file__).parent / "schema.sql"
GENESIS_HASH = b"\x00" * 32

VALID_KINDS = ("url", "env", "document", "api_key")
VALID_SEVERITIES = ("low", "medium", "high")
VALID_DECISIONS = ("Expected test", "Automated preview", "Investigate")


def digest_token(text):
    return hashlib.sha256(text.encode("utf-8")).digest()


def now_ts():
    return int(time())


def compute_entry_hash(prev_hash, trap_id, observed, method):
    payload = f"{trap_id}|{observed}|{method}".encode("utf-8")
    return hashlib.sha256(prev_hash + payload).digest()


def init_db(db_path):
    with closing(sqlite3.connect(db_path)) as db:
        db.execute("PRAGMA journal_mode=WAL")
        db.execute("PRAGMA foreign_keys=ON")
        db.executescript(SCHEMA_PATH.read_text())


def open_db(db_path):
    db = sqlite3.connect(db_path, timeout=5, isolation_level=None)
    db.row_factory = sqlite3.Row
    db.execute("PRAGMA foreign_keys=ON")
    return db


def create_trap(db, label, placement, kind, severity, raw_token, ttl_hours=None):
    created = now_ts()
    expires = created + int(ttl_hours * 3600) if ttl_hours else None
    db.execute("BEGIN IMMEDIATE")
    try:
        cur = db.execute(
            """
            INSERT INTO traps (label, placement, kind, severity, digest, created, expires)
            VALUES (?, ?, ?, ?, ?, ?, ?)
            """,
            (label, placement, kind, severity, digest_token(raw_token), created, expires),
        )
        db.execute("COMMIT")
        return cur.lastrowid
    except Exception:
        db.execute("ROLLBACK")
        raise


def record_hit(db, raw_token, method):
    """Record a hit if the token matches an active, non-expired decoy."""
    observed = now_ts()
    token_hash = digest_token(raw_token)

    # BEGIN IMMEDIATE serializes writes so the audit hash chain stays strictly ordered.
    db.execute("BEGIN IMMEDIATE")
    try:
        trap = db.execute(
            """
            SELECT id FROM traps
            WHERE digest = ?
              AND revoked IS NULL
              AND (expires IS NULL OR expires > ?)
            """,
            (token_hash, observed),
        ).fetchone()
        if not trap:
            db.execute("COMMIT")
            return False

        last = db.execute(
            "SELECT entry_hash FROM events ORDER BY id DESC LIMIT 1"
        ).fetchone()
        prev_hash = last["entry_hash"] if last else GENESIS_HASH
        entry_hash = compute_entry_hash(prev_hash, trap["id"], observed, method)

        db.execute(
            """
            INSERT INTO events (trap_id, observed, method, prev_hash, entry_hash)
            VALUES (?, ?, ?, ?, ?)
            """,
            (trap["id"], observed, method, prev_hash, entry_hash),
        )
        db.execute("COMMIT")
        return True
    except Exception:
        db.execute("ROLLBACK")
        raise


def retire_trap(db, trap_id):
    db.execute("BEGIN IMMEDIATE")
    try:
        updated = db.execute(
            "UPDATE traps SET revoked = ? WHERE id = ? AND revoked IS NULL",
            (now_ts(), trap_id),
        ).rowcount
        db.execute("COMMIT")
        return updated > 0
    except Exception:
        db.execute("ROLLBACK")
        raise


def review_event(db, event_id, decision, note=""):
    db.execute("BEGIN IMMEDIATE")
    try:
        updated = db.execute(
            """
            UPDATE events
            SET reviewed = ?, decision = ?, note = ?
            WHERE id = ? AND reviewed IS NULL
            """,
            (now_ts(), decision, note, event_id),
        ).rowcount
        db.execute("COMMIT")
        return updated > 0
    except Exception:
        db.execute("ROLLBACK")
        raise


def verify_audit_chain(db):
    """Recompute SHA-256 links across every event to detect manual DB tampering."""
    rows = db.execute(
        "SELECT id, trap_id, observed, method, prev_hash, entry_hash FROM events ORDER BY id ASC"
    ).fetchall()
    expected_prev = GENESIS_HASH

    for row in rows:
        if row["prev_hash"] != expected_prev:
            return {"valid": False, "checked": len(rows), "broken_event_id": row["id"]}
        expected_entry = compute_entry_hash(
            row["prev_hash"], row["trap_id"], row["observed"], row["method"]
        )
        if row["entry_hash"] != expected_entry:
            return {"valid": False, "checked": len(rows), "broken_event_id": row["id"]}
        expected_prev = row["entry_hash"]

    tip = expected_prev.hex()[:12] if rows else "empty"
    return {"valid": True, "checked": len(rows), "broken_event_id": None, "tip": tip}


def get_counts(db):
    now = now_ts()
    row = db.execute(
        """
        SELECT
            count(*) AS total,
            count(*) - count(reviewed) AS pending,
            (
                SELECT count(*) FROM traps
                WHERE revoked IS NULL AND (expires IS NULL OR expires > ?)
            ) AS active,
            (
                SELECT count(*) FROM traps
                WHERE revoked IS NOT NULL OR (expires IS NOT NULL AND expires <= ?)
            ) AS retired
        FROM events
        """,
        (now, now),
    ).fetchone()
    return dict(row)


def list_traps(db):
    now = now_ts()
    rows = db.execute(
        """
        SELECT
            t.id, t.label, t.placement, t.kind, t.severity,
            t.created, t.expires, t.revoked,
            count(e.id) AS hits,
            max(e.observed) AS last_hit,
            CASE
                WHEN t.revoked IS NOT NULL THEN 'Revoked'
                WHEN t.expires IS NOT NULL AND t.expires <= ? THEN 'Expired'
                ELSE 'Active'
            END AS state
        FROM traps t
        LEFT JOIN events e ON e.trap_id = t.id
        GROUP BY t.id
        ORDER BY t.id DESC
        """,
        (now,),
    ).fetchall()
    return rows


def list_events(db):
    return db.execute(
        """
        SELECT
            e.id, e.trap_id, e.observed, e.method, e.reviewed,
            e.decision, e.note, hex(substr(e.entry_hash, 1, 6)) AS short_hash,
            t.label, t.placement, t.kind, t.severity
        FROM events e
        JOIN traps t ON e.trap_id = t.id
        ORDER BY e.id DESC
        """
    ).fetchall()
