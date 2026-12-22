(function () {
  "use strict";

  const { KIND_LABELS, Lab, VALID_DECISIONS, formatUtc, nowTs, shortHash, tokenUrlsafe } = DigitalTrap;
  const { clipHash, el, flash, renderFacts, renderResponse, renderSnippet, severityBadge } = View;
  const { toHex } = Sha256;

  const HOUR = 3600;
  const LIVE_POLL_MS = 2000; // the real console polls /counts every 2 seconds

  const $ = selector => document.querySelector(selector);
  const requestForm = $("#request-form");
  const decoyForm = $("#decoy-form");
  const target = $("#target");
  const badge = $("#chain-badge");

  let lab;
  let tokens; // trap id → raw token, known only to whoever holds the decoy
  let edits; // event id → original method, for undoing a direct database edit
  let drafts; // event id → decision picked but not submitted yet
  let brokenId; // last broken event reported by a full check
  let pollTimer = 0;

  /* Sample state */

  function loadSample() {
    lab = new Lab();
    tokens = new Map();
    edits = new Map();
    drafts = new Map();
    brokenId = null;
    clearTimeout(pollTimer);

    const now = nowTs();
    const plant = options => {
      const { trap, token } = lab.createTrap(options);
      tokens.set(trap.id, token);
      return trap;
    };

    plant({ label: "VPN Recovery Link", placement: "Sandbox / IT notes", kind: "url", severity: "medium", created: now - 72 * HOUR });
    const budget = plant({ label: "Q4 Budget Draft", placement: "Sandbox / Finance", kind: "env", severity: "high", ttlHours: 24, created: now - 2 * HOUR });
    const salary = plant({ label: "Salary Review", placement: "Sandbox / HR", kind: "document", severity: "low", ttlHours: 24, created: now - 49 * HOUR });
    plant({ label: "Payroll Export", placement: "Sandbox / Integrations", kind: "api_key", severity: "high", created: now - 24 * HOUR });
    const onboarding = plant({ label: "Old Onboarding Link", placement: "Sandbox / Wiki", kind: "url", severity: "low", created: now - 120 * HOUR });

    lab.recordHit(tokens.get(onboarding.id), "GET", now - 96 * HOUR);
    lab.reviewEvent(1, "Expected test");
    onboarding.revoked = now - 72 * HOUR;
    lab.recordHit(tokens.get(salary.id), "HEAD", now - 30 * HOUR);
    lab.reviewEvent(2, "Automated preview");
    lab.recordHit(tokens.get(budget.id), "GET", now - HOUR);

    decoyForm.reset();
    requestForm.reset();
    $("#ready").hidden = true;
    $("#visitor").replaceChildren(
      el("p", { className: "surface-note", textContent: "Send a request to see the exact HTTP response." })
    );
    $("#defender").replaceChildren(
      el("p", { className: "surface-note", textContent: "A hit on an active decoy appears here and in the event log." })
    );
    say("Sample data loaded: 5 decoys, 3 events.");
    checkChain();
    render(budget.id);
  }

  /* Status lines */

  function say(text, isError = false) {
    const line = $("#operator-line");
    line.textContent = text;
    line.classList.toggle("error", isError);
  }

  function setBadge(ok, text) {
    badge.textContent = text;
    badge.classList.toggle("bad", !ok);
  }

  /** What a page load or the Verify button shows: the exact broken event. */
  function checkChain() {
    const result = lab.verifyAuditChain();
    brokenId = result.broken_event_id;
    if (result.valid) setBadge(true, `Audit chain OK (${result.checked}, tip ${result.tip})`);
    else setBadge(false, `Audit chain broken at event #${brokenId}`);
    return result;
  }

  /** What live polling shows: whether the chain is valid, without naming the event. */
  function pollChain() {
    if (lab.verifyAuditChain().valid) checkChain();
    else if (brokenId === null) setBadge(false, "Audit chain tampering detected");
  }

  /* Rendering */

  function render(selectedTarget = target.value) {
    const focusedId = document.activeElement?.id;
    renderTargets(selectedTarget);
    renderEvents();
    renderDecoys();
    if (focusedId) document.getElementById(focusedId)?.focus({ preventScroll: true });
  }

  function renderTargets(selected) {
    const options = [...lab.traps].reverse().map(trap =>
      el("option", { value: String(trap.id), textContent: `#${trap.id} ${trap.label} (${lab.trapState(trap)})` })
    );
    options.push(
      el("option", { value: "unknown-link", textContent: "Unknown token at /d/" }),
      el("option", { value: "unknown-api", textContent: "Unknown token at /api/v1/export/" })
    );
    target.replaceChildren(...options);
    target.value = String(selected);
    updateMethods();
  }

  const targetIsApi = () =>
    target.value === "unknown-api" || lab.trapById(Number(target.value))?.kind === "api_key";

  /** Only the API route accepts POST. */
  function updateMethods() {
    const post = requestForm.querySelector('[value="POST"]');
    post.disabled = !targetIsApi();
    if (post.disabled && post.checked) requestForm.querySelector('[value="GET"]').checked = true;
  }

  function renderReview(event) {
    if (event.reviewed !== null) {
      return [
        `${event.decision} `,
        el("button", {
          type: "button",
          className: "quiet small",
          id: `again-${event.id}`,
          textContent: "Review again",
          onclick: () => review(event.id, event.decision),
        }),
      ];
    }
    const select = el(
      "select",
      { id: `decision-${event.id}`, onchange: () => drafts.set(event.id, select.value) },
      el("option", { value: "", textContent: "Classify hit" }),
      ...VALID_DECISIONS.map(decision => el("option", { textContent: decision }))
    );
    select.setAttribute("aria-label", `Classification for event ${event.id}`);
    select.value = drafts.get(event.id) || "";
    return [
      select,
      " ",
      el("button", {
        type: "button",
        className: "primary small",
        id: `review-${event.id}`,
        textContent: "Review",
        onclick: () => {
          if (select.value) review(event.id, select.value);
          else select.focus();
        },
      }),
    ];
  }

  function renderEvents() {
    const rows = [...lab.events].reverse().map(event => {
      const trap = lab.trapById(event.trapId);
      const edited = edits.has(event.id);
      const state = brokenId === null || event.id < brokenId ? "" : event.id === brokenId ? "mismatch" : "unverified";
      const flag = { mismatch: "broken here", unverified: "not trusted" }[state];
      return el(
        "tr",
        { className: state },
        el("td", {}, el("span", { className: "event-id" }, `#${event.id} `, flag || ""), formatUtc(event.observed)),
        el("td", {}, `${trap.label} `, severityBadge(trap.severity)),
        el("td", {}, el("code", { className: edited ? "edited" : "", textContent: event.method })),
        el("td", {}, el("code", { textContent: shortHash(event.entryHash), title: toHex(event.entryHash) })),
        el("td", { className: "review" }, ...renderReview(event)),
        el(
          "td",
          {},
          el("button", {
            type: "button",
            className: `${edited ? "quiet" : "danger"} small`,
            id: `tamper-${event.id}`,
            textContent: edited ? "Undo edit" : "Tamper event",
            onclick: () => toggleTamper(event),
          })
        )
      );
    });
    $("#events").replaceChildren(...rows);
  }

  function renderDecoys() {
    const rows = [...lab.traps].reverse().map(trap => {
      const state = lab.trapState(trap);
      const ended = trap.revoked ?? trap.expires;
      const action =
        state === "Active"
          ? el("button", {
              type: "button",
              className: "quiet small",
              id: `revoke-${trap.id}`,
              textContent: "Revoke",
              onclick: () => revoke(trap.id),
            })
          : `${formatUtc(ended)} UTC`;
      return el(
        "tr",
        {},
        el("td", {}, `#${trap.id} ${trap.label} `, severityBadge(trap.severity)),
        el("td", { textContent: KIND_LABELS[trap.kind] }),
        el("td", { textContent: trap.placement }),
        el("td", { textContent: lab.events.filter(e => e.trapId === trap.id).length }),
        el("td", { className: `state-${state.toLowerCase()}`, textContent: state }),
        el("td", {}, action)
      );
    });
    $("#decoys").replaceChildren(...rows);

    const counts = lab.counts();
    $("#counts").textContent =
      `${counts.active} active, ${counts.retired} inactive, ${counts.total} hits, ${counts.pending} awaiting review`;
  }

  /* Visitor actions */

  function sendRequest() {
    const method = new FormData(requestForm).get("method");
    const trap = lab.trapById(Number(target.value));
    const token = trap ? tokens.get(trap.id) : tokenUrlsafe();
    const path = `${targetIsApi() ? "/api/v1/export/" : "/d/"}${token}`;
    const { response, event } = lab.request(method, path);

    renderResponse($("#visitor"), { method, path, response });

    if (event) {
      const facts = el("dl", { className: "facts" });
      renderFacts(facts, [
        ["Observed", `${formatUtc(event.observed)} UTC`],
        ["prev_hash", clipHash(toHex(event.prevHash))],
        ["entry_hash", clipHash(toHex(event.entryHash))],
      ]);
      $("#defender").replaceChildren(
        el("p", { className: "hit-title" }, `Event #${event.id}: ${trap.label} `, severityBadge(trap.severity)),
        facts
      );
      flash($("#defender-pane"));
    } else {
      const reason = trap
        ? `This decoy is ${lab.trapState(trap).toLowerCase()}, so the hit is ignored. Past events stay.`
        : "No stored digest matches this token.";
      $("#defender").replaceChildren(
        el("p", { className: "quiet-title", textContent: "Nothing recorded." }),
        el("p", { className: "surface-note", textContent: `${reason} The visitor gets the same response either way.` })
      );
    }
    pollChain();
    render();
  }

  /* Operator actions. Each one reloads the real console, so it also rechecks the chain. */

  function createDecoy() {
    const form = new FormData(decoyForm);
    const expiry = form.get("expiry");
    const result = lab.createTrap({
      label: form.get("label"),
      placement: form.get("placement"),
      kind: form.get("kind"),
      severity: form.get("severity"),
      ttlHours: expiry === "never" ? null : 24,
      created: expiry === "expired" ? nowTs() - 25 * HOUR : nowTs(),
    });
    if (result.error) {
      say(`POST /traps → HTTP ${result.status}. ${result.error}`, true);
      return;
    }

    const { trap, token, artifact } = result;
    tokens.set(trap.id, token);
    $("#ready").hidden = false;
    $("#ready-url").textContent = artifact.url;
    $("#ready-file").hidden = !artifact.content;
    if (artifact.content) {
      $("#ready-name").textContent = artifact.filename;
      renderSnippet($("#ready-content"), artifact.content, artifact.url);
    }
    decoyForm.reset();
    say(`POST /traps → HTTP 201 Created. Decoy #${trap.id} is selected as the request target.`);
    checkChain();
    render(trap.id);
  }

  function review(id, decision) {
    if (lab.reviewEvent(id, decision)) {
      drafts.delete(id);
      say(`POST /review/${id} → HTTP 302 Found. Event #${id} is now “${decision}”.`);
      checkChain();
    } else {
      say(`POST /review/${id} → HTTP 409 Conflict. An event can be reviewed only once.`, true);
    }
    render();
    document.getElementById(`again-${id}`)?.focus({ preventScroll: true });
  }

  function revoke(id) {
    lab.retireTrap(id);
    const hits = lab.events.filter(e => e.trapId === id).length;
    say(`POST /retire/${id} → HTTP 302 Found. New hits are ignored, ${hits} past ${hits === 1 ? "event stays" : "events stay"}.`);
    checkChain();
    render();
  }

  /** Edit a stored row behind the console's back, or put the original value back. */
  function toggleTamper(event) {
    clearTimeout(pollTimer);
    if (edits.has(event.id)) {
      event.method = edits.get(event.id);
      edits.delete(event.id);
      say(`Direct edit undone: event #${event.id} is ${event.method} again.`);
      checkChain();
    } else {
      const previous = event.method;
      edits.set(event.id, previous);
      event.method = previous === "GET" ? "HEAD" : "GET";
      say(`Direct database edit: event #${event.id} changed from ${previous} to ${event.method}. Now verify the chain.`, true);
      pollTimer = setTimeout(pollChain, LIVE_POLL_MS);
    }
    render();
  }

  function verify() {
    clearTimeout(pollTimer);
    const result = checkChain();
    say(
      result.valid
        ? `GET /verify → all ${result.checked} events match their hashes.`
        : `GET /verify → stored hash does not match the row. Broken at event #${result.broken_event_id}.`,
      !result.valid
    );
    render();
  }

  decoyForm.addEventListener("submit", event => {
    event.preventDefault();
    createDecoy();
  });
  requestForm.addEventListener("submit", event => {
    event.preventDefault();
    sendRequest();
  });
  target.addEventListener("change", updateMethods);
  $("#verify").addEventListener("click", verify);
  $("#reset").addEventListener("click", loadSample);

  View.setupAboutDialog();
  loadSample();
})();
