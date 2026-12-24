# Digital Trap

A local **honeytoken intrusion detection** lab built with **Flask** and **SQLite** for the AUCA Information Security course.

## What it does
Normal folders get opened all day, so access logs are full of noise. A **honeytoken** is a planted decoy file, link, or API endpoint that nobody has a legitimate reason to touch — so any request to it is an immediate, high-signal alert.

Digital Trap lets an operator:
- Plant four types of synthetic decoys: **Secret URL**, **`.env` Credentials File**, **HTML Document Beacon**, and **API Export Endpoint** (`401 JSON`).
- Set severity (`low`, `medium`, `high`) and optional expiration (`24h`, `7d`, `30d`, or `never`).
- Receive silent hits while the visitor only sees a plain `404 Not Found` (or `401 Unauthorized` for API decoys).
- Classify alerts (`Expected test`, `Automated preview`, `Investigate`), revoke decoys without losing history, and verify a **SHA-256 tamper-evident audit chain**.
- Export events as **CSV** or **JSON + chain proof**.

## Links
- [Interactive presentation](presentation/index.html) (open directly in a browser)
- [SQLite schema](schema.sql)
- [Defense guide](docs/defense.md)
- [Cisco Networking Academy — Ethical Hacker certificate](docs/cisco-ethical-hacker-certificate.pdf)

## Quick start
Needs macOS or Linux and Python 3.11+.

```sh
./Run.command
```

This creates `.venv`, installs Flask, generates a random local operator key in `.state/operator`, prints it in the terminal, and opens `http://127.0.0.1:5182/`. Press `Ctrl+C` to stop.

## How it is built
- `schema.sql` — 2 SQLite tables: `traps` (hashed decoys) and `events` (hash-chained hit log).
- `storage.py` — atomic `BEGIN IMMEDIATE` database writes and SHA-256 chain verification (`verify_audit_chain`).
- `decoys.py` — synthetic decoy generators (`.env`, `.html`, API snippet) for one-time download.
- `app.py` — Flask routes, loopback-only check, CSRF protection, 5-attempt login lockout (`429`), strict security headers, and CSV/JSON exports.
- `templates/` & `static/` — operator console UI with 2-second live polling and chain check button.
- `presentation/` — standalone browser presentation and interactive sandbox.

## Security design & limits
- **No raw secrets in SQLite:** only the 32-byte SHA-256 digest of each decoy token is stored; the full URL and downloadable decoy file appear once on creation.
- **Minimal evidence:** IP addresses, cookies, User-Agent strings, and query strings are never stored. Flask's default request logger is disabled so tokens do not leak to terminal logs.
- **Tamper-evident audit log:** each event hashes `prev_hash || trap_id|observed|method` with SHA-256. Modifying or deleting an earlier event's core fields breaks the chain and is caught by `/verify` (note: review notes are mutable metadata outside the hash, and someone with full disk access could recompute the entire chain or truncate the latest rows).
- **Loopback & lockout:** rejects non-loopback clients (`403`), enforces CSRF tokens on every `POST`, and locks login for 60 seconds after 5 wrong keys (`429`).
- **Honest limits:** Digital Trap only detects requests that hit the local decoy handler. If a file is copied and never opened, there is no alert. Link previews can send `HEAD` requests, so hits must be reviewed before attributing an incident.

## Cisco Networking Academy certificate
Completed **Ethical Hacker** through Cisco Networking Academy on **23 Dec 2026** (Cert ID: `e5debdc4-1676-44c2-baa1-3b4e38a58b34`): [docs/cisco-ethical-hacker-certificate.pdf](docs/cisco-ethical-hacker-certificate.pdf).
