# Digital Trap — Easy Defense Guide

## 1. Explain the project in 30 seconds
Digital Trap is a local honeytoken lab built with Flask and SQLite. Instead of trying to inspect noisy normal file access, the operator plants fake resources (a secret link, a fake `.env` file, an HTML beacon, or a fake API endpoint) that have no real business use. Whenever someone touches a decoy, the visitor gets a normal `404` (or `401` for API), while the console silently logs the hit into a SHA-256 hash-chained audit log.

## 2. Explain the code in 4 lines
- **`schema.sql`** — 2 tables: `traps` (stores only the 32-byte SHA-256 hash of each token) and `events` (stores hits linked by `prev_hash` → `entry_hash`).
- **`storage.py`** — database operations using `BEGIN IMMEDIATE` transactions so concurrent hits never break the hash chain, plus `verify_audit_chain()` to detect manual database edits.
- **`decoys.py`** — builds ready-to-drop synthetic decoy artifacts (`.env`, `.html`, API config) served once from the session.
- **`app.py`** — Flask console with loopback-only access (`127.0.0.1`), CSRF checks, 5-attempt login lockout (`429`), strict CSP / `no-referrer` headers, and CSV/JSON exports.

## 3. Live demo steps (3 minutes)
Start `./Run.command` and sign in before sharing the screen (keep the operator key off the projector).

1. **Create a decoy:** In **Overview**, create `Q4 Budget` in `Sandbox / Finance` as `.env Credentials` (High severity, 24h TTL). Notice the raw URL and one-time download appear only once.
2. **Trigger a hit:** Click **Open test link** — the visitor tab shows a plain `404 Not Found`. Return to the console and watch the live 2-second alert banner appear.
3. **Classify the hit:** Open **Events**, classify it as `Expected test` with a short note, and click **Review**. (Try reviewing twice → blocked with `409 Conflict`.)
4. **Revoke & re-test:** Open **Decoys**, click **Revoke**, and reopen the same link. Response is still `404`, old event stays in history, and no new hit is added.
5. **Verify chain & export:** Click **Verify chain** (`Audit chain OK`), then export **JSON + chain** or **CSV** to show traceable audit evidence with zero leaked tokens or client fingerprints.

## 4. Short answers to common questions
- **Why return `404` (or `401` for API)?**
  Active, revoked, expired, and unknown tokens all return the exact same response so a visitor gets no confirmation that they triggered a decoy.
- **Why hash the decoy token with SHA-256?**
  Even if someone reads `lab.sqlite`, they cannot recover the live decoy URLs from 32-byte digests.
- **How does the audit chain detect tampering?**
  Each event computes `entry_hash = SHA-256(prev_hash || trap_id|observed|method)`. If anyone edits or deletes an old row in SQLite, `verify_audit_chain()` immediately flags the exact broken event ID.
- **Why disable Werkzeug logging and omit IP / User-Agent?**
  Default Flask logs print the full request path (which contains the secret token), and this local lab follows data minimization: we only need to know *which decoy* was touched and *when*.
- **Why use `BEGIN IMMEDIATE` in SQLite?**
  It serializes concurrent writes so two simultaneous hits cannot read the same `prev_hash` and fork the audit chain.
- **What is the main limitation?**
  If someone copies a folder without opening the link or file, Digital Trap sees nothing. Also, chat apps or browsers can trigger `HEAD` previews, which is why every event goes through operator review.
