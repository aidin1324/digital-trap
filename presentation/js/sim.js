/* In-memory model of Digital Trap. Mirrors storage.py, decoys.py and the public routes in app.py. */
(function (root) {
  "use strict";

  const { sha256, toHex } = root.Sha256;

  const HOST_URL = "http://127.0.0.1:5182/";
  const GENESIS_HASH = new Uint8Array(32);

  const VALID_KINDS = ["url", "env", "document", "api_key"];
  const VALID_SEVERITIES = ["low", "medium", "high"];
  const VALID_DECISIONS = ["Expected test", "Automated preview", "Investigate"];

  const KIND_LABELS = {
    url: "Secret URL",
    env: ".env Credentials File",
    document: "HTML Document Beacon",
    api_key: "API Export Endpoint",
  };

  const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

  const nowTs = () => Math.floor(Date.now() / 1000);
  const pad = n => String(n).padStart(2, "0");
  const sameBytes = (a, b) => a.length === b.length && a.every((byte, i) => byte === b[i]);
  const charCount = text => [...text].length;

  /** Same output as strftime("%d %b %Y, %H:%M:%S") in UTC. */
  function formatUtc(timestamp) {
    const d = new Date(timestamp * 1000);
    const date = `${pad(d.getUTCDate())} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
    return `${date}, ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}`;
  }

  /** Same shape as secrets.token_urlsafe(32): 32 random bytes, 43 URL-safe characters. */
  function tokenUrlsafe() {
    const bytes = crypto.getRandomValues(new Uint8Array(32));
    return btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  }

  function computeEntryHash(prevHash, trapId, observed, method) {
    const payload = new TextEncoder().encode(`${trapId}|${observed}|${method}`);
    const message = new Uint8Array(prevHash.length + payload.length);
    message.set(prevHash);
    message.set(payload, prevHash.length);
    return sha256(message);
  }

  /** hex(substr(entry_hash, 1, 6)), as shown in the event table. */
  const shortHash = hash => toHex(hash).slice(0, 12).toUpperCase();

  function slug(text) {
    const clean = text.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
    return clean.slice(0, 32) || "decoy";
  }

  const escapeHtml = text =>
    text
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#x27;");

  function buildDecoyArtifact(kind, label, rawToken) {
    const base = HOST_URL.replace(/\/+$/, "");

    if (kind === "api_key") {
      const url = `${base}/api/v1/export/${rawToken}`;
      return {
        url,
        filename: `${slug(label)}-api.txt`,
        content:
          `# Synthetic internal export config (${label})\n` +
          `EXPORT_ENDPOINT=${url}\n` +
          `curl -sS ${url}\n`,
        hint: "Returns HTTP 401 JSON like a real protected API while logging the hit.",
      };
    }

    const url = `${base}/d/${rawToken}`;

    if (kind === "env") {
      return {
        url,
        filename: `${slug(label)}.env`,
        content:
          `# Local sandbox decoy: ${label}\n` +
          "APP_ENV=staging\n" +
          "DB_HOST=127.0.0.1\n" +
          `AUDIT_CALLBACK_URL=${url}\n` +
          "BACKUP_BUCKET=sandbox-finance-archive\n",
        hint: "Drop this synthetic .env file into a local test folder.",
      };
    }

    if (kind === "document") {
      const title = escapeHtml(label);
      return {
        url,
        filename: `${slug(label)}.html`,
        content:
          "<!doctype html>\n" +
          '<html lang="en">\n' +
          `<head><meta charset="utf-8"><title>${title}</title></head>\n` +
          '<body style="font-family:system-ui,sans-serif;max-width:640px;margin:60px auto;color:#222">\n' +
          `  <h1>${title}</h1>\n` +
          "  <p>Internal draft — please contact Finance for the updated copy.</p>\n" +
          `  <img src="${url}" alt="" width="1" height="1">\n` +
          "</body>\n" +
          "</html>\n",
        hint: "Opening this local HTML file triggers a silent beacon request.",
      };
    }

    return {
      url,
      filename: null,
      content: null,
      hint: "Paste this URL into a local scratch note or bookmark.",
    };
  }

  class Lab {
    constructor() {
      this.traps = [];
      this.events = [];
    }

    /** POST /traps */
    createTrap({ label, placement, kind = "url", severity = "medium", ttlHours = null, rawToken, created }) {
      label = label.trim();
      placement = placement.trim();
      const labelOk = charCount(label) >= 1 && charCount(label) <= 80;
      const placementOk = charCount(placement) >= 1 && charCount(placement) <= 100;
      if (!labelOk || !placementOk) {
        return { status: 400, error: "Enter a decoy name (1–80 chars) and placement (1–100 chars)." };
      }
      if (!VALID_KINDS.includes(kind) || !VALID_SEVERITIES.includes(severity)) {
        return { status: 400, error: "Invalid decoy configuration." };
      }

      const token = rawToken || tokenUrlsafe();
      const createdAt = created ?? nowTs();
      const trap = {
        id: this.traps.length + 1,
        label,
        placement,
        kind,
        severity,
        digest: sha256(token),
        created: createdAt,
        expires: ttlHours ? createdAt + ttlHours * 3600 : null,
        revoked: null,
      };
      this.traps.push(trap);
      return { status: 201, trap, token, artifact: buildDecoyArtifact(kind, label, token) };
    }

    trapState(trap, now = nowTs()) {
      if (trap.revoked !== null) return "Revoked";
      if (trap.expires !== null && trap.expires <= now) return "Expired";
      return "Active";
    }

    trapById(id) {
      return this.traps.find(trap => trap.id === id);
    }

    recordHit(rawToken, method, observed = nowTs()) {
      const digest = sha256(rawToken);
      const trap = this.traps.find(t => sameBytes(t.digest, digest));
      if (!trap || this.trapState(trap, observed) !== "Active") return null;

      const last = this.events[this.events.length - 1];
      const prevHash = last ? last.entryHash : GENESIS_HASH;
      const event = {
        id: this.events.length + 1,
        trapId: trap.id,
        observed,
        method,
        reviewed: null,
        decision: null,
        note: "",
        prevHash,
        entryHash: computeEntryHash(prevHash, trap.id, observed, method),
      };
      this.events.push(event);
      return event;
    }

    /** What a visitor receives, plus the event the defender may have gained. */
    request(method, path) {
      const api = path.match(/^\/api\/v1\/export\/([^/]+)$/);
      const link = path.match(/^\/d\/([^/]+)$/);
      const allowed = api ? ["GET", "HEAD", "POST"] : ["GET", "HEAD"];
      if ((!api && !link) || !allowed.includes(method)) {
        throw new Error(`No decoy route for ${method} ${path}`);
      }

      const event = this.recordHit((api || link)[1], method);
      const response = api
        ? {
            status: 401,
            reason: "Unauthorized",
            contentType: "application/json",
            body: '{"error":"invalid_token","status":401}\n',
          }
        : {
            status: 404,
            reason: "Not Found",
            contentType: "text/plain; charset=utf-8",
            body: "Not found.\n",
          };
      if (method === "HEAD") response.body = "";
      return { response, event };
    }

    /** POST /retire/<id>: false means HTTP 409. */
    retireTrap(id) {
      const trap = this.trapById(id);
      if (!trap || trap.revoked !== null) return false;
      trap.revoked = nowTs();
      return true;
    }

    /** POST /review/<id>: false means HTTP 409. */
    reviewEvent(id, decision, note = "") {
      const event = this.events.find(e => e.id === id);
      if (!event || event.reviewed !== null) return false;
      event.reviewed = nowTs();
      event.decision = decision;
      event.note = note;
      return true;
    }

    /** GET /verify */
    verifyAuditChain() {
      const checked = this.events.length;
      let expectedPrev = GENESIS_HASH;

      for (const row of this.events) {
        const expectedEntry = computeEntryHash(row.prevHash, row.trapId, row.observed, row.method);
        if (!sameBytes(row.prevHash, expectedPrev) || !sameBytes(row.entryHash, expectedEntry)) {
          return { valid: false, checked, broken_event_id: row.id };
        }
        expectedPrev = row.entryHash;
      }

      const tip = checked ? toHex(expectedPrev).slice(0, 12) : "empty";
      return { valid: true, checked, broken_event_id: null, tip };
    }

    counts() {
      const active = this.traps.filter(trap => this.trapState(trap) === "Active").length;
      return {
        total: this.events.length,
        pending: this.events.filter(e => e.reviewed === null).length,
        active,
        retired: this.traps.length - active,
      };
    }
  }

  root.DigitalTrap = {
    KIND_LABELS,
    VALID_DECISIONS,
    Lab,
    buildDecoyArtifact,
    computeEntryHash,
    formatUtc,
    nowTs,
    shortHash,
    tokenUrlsafe,
  };
})(globalThis);
