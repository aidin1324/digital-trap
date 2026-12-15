"""Loopback-only honeytoken lab with tamper-evident audit chain."""

import csv
import hmac
import io
import ipaddress
import json
import logging
import os
import secrets
from datetime import UTC, datetime
from pathlib import Path
from time import monotonic

from flask import (
    Flask,
    Response,
    abort,
    g,
    jsonify,
    redirect,
    render_template,
    request,
    session,
)

from decoys import KIND_LABELS, build_decoy_artifact
from storage import (
    VALID_DECISIONS,
    VALID_KINDS,
    VALID_SEVERITIES,
    create_trap,
    digest_token,
    get_counts,
    init_db,
    list_events,
    list_traps,
    open_db,
    record_hit,
    retire_trap,
    review_event,
    verify_audit_chain,
)

ROOT = Path(__file__).parent
STATE = ROOT / ".state"

MAX_LOGIN_ATTEMPTS = 5
LOCKOUT_SECONDS = 60

TTL_OPTIONS = {
    "none": None,
    "24h": 24,
    "7d": 24 * 7,
    "30d": 24 * 30,
}


def format_utc(timestamp):
    return datetime.fromtimestamp(timestamp, UTC).strftime("%d %b %Y, %H:%M:%S")


def create_app(db_path, admin_key):
    app = Flask(__name__)
    app.config.update(
        SECRET_KEY=secrets.token_hex(32),
        SESSION_COOKIE_NAME="dt",
        SESSION_COOKIE_SAMESITE="Strict",
        MAX_CONTENT_LENGTH=8192,
        TRUSTED_HOSTS=["127.0.0.1", "localhost"],
    )

    admin_hash = digest_token(admin_key)
    login_failures = {"count": 0, "locked_until": 0.0}

    app.jinja_env.filters["utc"] = format_utc
    app.jinja_env.globals["kind_labels"] = KIND_LABELS
    init_db(db_path)

    @app.before_request
    def guard_request():
        if not ipaddress.ip_address(request.remote_addr).is_loopback:
            abort(403)
        if request.endpoint == "static":
            return

        g.db = open_db(db_path)
        if request.endpoint in ("observe_url", "observe_api"):
            return

        session.setdefault("csrf", secrets.token_hex(24))
        if request.method == "POST" and request.form.get("csrf") != session["csrf"]:
            abort(403)

        if not session.get("auth") and request.endpoint != "login":
            return redirect("/login")

    @app.teardown_request
    def close_db(_error):
        if "db" in g:
            g.db.close()

    @app.after_request
    def security_headers(response):
        response.headers.update(
            {
                "Cache-Control": "no-store",
                "Referrer-Policy": "no-referrer",
                "X-Content-Type-Options": "nosniff",
                "Content-Security-Policy": (
                    "default-src 'self'; frame-ancestors 'none'; "
                    "base-uri 'none'; form-action 'self'"
                ),
            }
        )
        return response

    @app.route("/login", methods=["GET", "POST"])
    def login():
        now = monotonic()
        if request.method == "POST":
            if now < login_failures["locked_until"]:
                wait = int(login_failures["locked_until"] - now) + 1
                return render_template("login.html", locked=wait), 429

            candidate = digest_token(request.form.get("key", ""))
            if hmac.compare_digest(candidate, admin_hash):
                login_failures["count"] = 0
                login_failures["locked_until"] = 0.0
                session.clear()
                session["auth"] = True
                return redirect("/")

            login_failures["count"] += 1
            if login_failures["count"] >= MAX_LOGIN_ATTEMPTS:
                login_failures["locked_until"] = now + LOCKOUT_SECONDS
                login_failures["count"] = 0
                return render_template("login.html", locked=LOCKOUT_SECONDS), 429

            remaining = MAX_LOGIN_ATTEMPTS - login_failures["count"]
            return render_template("login.html", invalid=True, remaining=remaining), 401

        return render_template("login.html")

    @app.post("/logout")
    def logout():
        session.clear()
        return redirect("/login")

    def render_console(tab="Overview", artifact=None, error=None):
        if tab not in ("Overview", "Decoys", "Events"):
            abort(404)
        chain = verify_audit_chain(g.db)
        return render_template(
            "console.html",
            **get_counts(g.db),
            tab=tab,
            traps=list_traps(g.db),
            events=list_events(g.db),
            chain=chain,
            artifact=artifact,
            error=error,
        )

    @app.get("/")
    def index():
        return render_console(request.args.get("tab", "Overview"))

    @app.get("/counts")
    def counts_json():
        data = get_counts(g.db)
        data["chain_valid"] = verify_audit_chain(g.db)["valid"]
        return jsonify(data)

    @app.get("/verify")
    def verify_json():
        return jsonify(verify_audit_chain(g.db))

    @app.post("/traps")
    def add_trap():
        label = request.form.get("label", "").strip()
        placement = request.form.get("placement", "").strip()
        kind = request.form.get("kind", "url")
        severity = request.form.get("severity", "medium")
        ttl_key = request.form.get("ttl", "none")

        if not (1 <= len(label) <= 80 and 1 <= len(placement) <= 100):
            return render_console(
                error="Enter a decoy name (1–80 chars) and placement (1–100 chars)."
            ), 400
        if kind not in VALID_KINDS or severity not in VALID_SEVERITIES or ttl_key not in TTL_OPTIONS:
            return render_console(error="Invalid decoy configuration."), 400

        raw_token = secrets.token_urlsafe(32)
        create_trap(g.db, label, placement, kind, severity, raw_token, TTL_OPTIONS[ttl_key])
        artifact = build_decoy_artifact(kind, label, request.host_url, raw_token)

        if artifact["filename"]:
            session["pending_artifact"] = {
                "filename": artifact["filename"],
                "mimetype": artifact["mimetype"],
                "content": artifact["content"],
            }
        else:
            session.pop("pending_artifact", None)

        return render_console("Decoys", artifact=artifact), 201

    @app.get("/traps/download")
    def download_artifact():
        artifact = session.pop("pending_artifact", None)
        if not artifact:
            abort(404)
        return Response(
            artifact["content"],
            mimetype=artifact["mimetype"],
            headers={
                "Content-Disposition": f'attachment; filename="{artifact["filename"]}"'
            },
        )

    @app.route("/d/<token>", methods=["GET", "HEAD"], provide_automatic_options=False)
    def observe_url(token):
        record_hit(g.db, token, request.method)
        return Response("Not found.\n", 404, mimetype="text/plain")

    @app.route(
        "/api/v1/export/<token>",
        methods=["GET", "HEAD", "POST"],
        provide_automatic_options=False,
    )
    def observe_api(token):
        record_hit(g.db, token, request.method)
        return jsonify({"error": "invalid_token", "status": 401}), 401

    @app.post("/retire/<int:trap_id>")
    def retire(trap_id):
        if not retire_trap(g.db, trap_id):
            abort(409)
        return redirect("/?tab=Decoys")

    @app.post("/review/<int:event_id>")
    def review(event_id):
        decision = request.form.get("decision", "")
        note = request.form.get("note", "").strip()
        if decision not in VALID_DECISIONS or len(note) > 200:
            abort(400)
        if not review_event(g.db, event_id, decision, note):
            abort(409)
        return redirect("/?tab=Events")

    @app.get("/export")
    def export_csv():
        buf = io.StringIO()
        writer = csv.writer(buf)
        writer.writerow(
            ["event", "trap", "observed_utc", "method", "decision", "reviewed_utc", "chain_hash"]
        )
        for row in g.db.execute(
            "SELECT id, trap_id, observed, method, decision, reviewed, hex(entry_hash) AS h FROM events ORDER BY id"
        ):
            writer.writerow(
                [
                    row["id"],
                    row["trap_id"],
                    format_utc(row["observed"]),
                    row["method"],
                    row["decision"] or "Unreviewed",
                    format_utc(row["reviewed"]) if row["reviewed"] else "",
                    row["h"],
                ]
            )
        return Response(
            buf.getvalue(),
            mimetype="text/csv",
            headers={"Content-Disposition": "attachment; filename=events.csv"},
        )

    @app.get("/export.json")
    def export_json():
        rows = [
            {
                "event": row["id"],
                "trap": row["trap_id"],
                "observed_utc": format_utc(row["observed"]),
                "method": row["method"],
                "decision": row["decision"] or "Unreviewed",
                "reviewed_utc": format_utc(row["reviewed"]) if row["reviewed"] else None,
                "chain_hash": row["h"],
            }
            for row in g.db.execute(
                "SELECT id, trap_id, observed, method, decision, reviewed, hex(entry_hash) AS h FROM events ORDER BY id"
            )
        ]
        bundle = {
            "audit_chain": verify_audit_chain(g.db),
            "events": rows,
        }
        return Response(
            json.dumps(bundle, indent=2),
            mimetype="application/json",
            headers={"Content-Disposition": "attachment; filename=audit-bundle.json"},
        )

    return app


if __name__ == "__main__":
    os.umask(0o077)
    STATE.mkdir(exist_ok=True)
    key_file = STATE / "operator"
    if not key_file.exists():
        key_file.write_text(secrets.token_urlsafe(24))

    # Disable default Flask request logging so raw decoy tokens never appear in terminal logs.
    logging.getLogger("werkzeug").disabled = True
    print(
        "Console at http://127.0.0.1:5182/  |  Operator key in .state/operator",
        flush=True,
    )
    create_app(STATE / "lab.sqlite", key_file.read_text().strip()).run(
        host="127.0.0.1", port=5182
    )
