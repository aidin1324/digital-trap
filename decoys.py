"""Synthetic decoy artifact builders for local honeytoken experiments."""

import html
import re

KIND_LABELS = {
    "url": "Secret URL",
    "env": ".env Credentials File",
    "document": "HTML Document Beacon",
    "api_key": "API Export Endpoint",
}


def _slug(text):
    clean = re.sub(r"[^a-z0-9]+", "-", text.lower()).strip("-")
    return clean[:32] or "decoy"


def build_decoy_artifact(kind, label, host_url, raw_token):
    """Build the decoy URL and optional downloadable file for one-time display."""
    base = host_url.rstrip("/")

    if kind == "api_key":
        url = f"{base}/api/v1/export/{raw_token}"
        snippet = (
            f"# Synthetic internal export config ({label})\n"
            f"EXPORT_ENDPOINT={url}\n"
            f"curl -sS {url}\n"
        )
        return {
            "url": url,
            "filename": f"{_slug(label)}-api.txt",
            "mimetype": "text/plain; charset=utf-8",
            "content": snippet,
            "hint": "Returns HTTP 401 JSON like a real protected API while logging the hit.",
        }

    url = f"{base}/d/{raw_token}"

    if kind == "env":
        content = (
            f"# Local sandbox decoy: {label}\n"
            "APP_ENV=staging\n"
            "DB_HOST=127.0.0.1\n"
            f"AUDIT_CALLBACK_URL={url}\n"
            "BACKUP_BUCKET=sandbox-finance-archive\n"
        )
        return {
            "url": url,
            "filename": f"{_slug(label)}.env",
            "mimetype": "text/plain; charset=utf-8",
            "content": content,
            "hint": "Drop this synthetic .env file into a local test folder.",
        }

    if kind == "document":
        safe_title = html.escape(label)
        content = (
            "<!doctype html>\n"
            "<html lang=\"en\">\n"
            f"<head><meta charset=\"utf-8\"><title>{safe_title}</title></head>\n"
            "<body style=\"font-family:system-ui,sans-serif;max-width:640px;margin:60px auto;color:#222\">\n"
            f"  <h1>{safe_title}</h1>\n"
            "  <p>Internal draft — please contact Finance for the updated copy.</p>\n"
            f"  <img src=\"{url}\" alt=\"\" width=\"1\" height=\"1\">\n"
            "</body>\n"
            "</html>\n"
        )
        return {
            "url": url,
            "filename": f"{_slug(label)}.html",
            "mimetype": "text/html; charset=utf-8",
            "content": content,
            "hint": "Opening this local HTML file triggers a silent beacon request.",
        }

    return {
        "url": url,
        "filename": None,
        "mimetype": None,
        "content": None,
        "hint": "Paste this URL into a local scratch note or bookmark.",
    }
