(function () {
  "use strict";

  const { KIND_LABELS, Lab, computeEntryHash, formatUtc, shortHash, tokenUrlsafe } = DigitalTrap;
  const { sha256, toHex } = Sha256;
  const { clipHash, el, flash, reducedMotion, renderFacts, renderResponse, renderSnippet, severityBadge } = View;
  const { sideOf } = Wire;

  const $ = selector => document.querySelector(selector);

  /* Chapter navigation */

  function setupNavigation() {
    const topbar = $(".topbar");
    const chapters = [...document.querySelectorAll(".chapter")];
    const links = [...document.querySelectorAll(".chapters a")];
    let target = null; // chapter being scrolled to, so quick clicker presses add up
    let settle = 0;

    function currentIndex() {
      if (target !== null) return target;
      const line = window.innerHeight * 0.4;
      return Math.max(0, chapters.findLastIndex(c => c.getBoundingClientRect().top <= line));
    }

    function markCurrent() {
      const id = `#${chapters[currentIndex()].id}`;
      for (const link of links) {
        if (link.getAttribute("href") === id) link.setAttribute("aria-current", "true");
        else link.removeAttribute("aria-current");
      }
    }

    function settleSoon() {
      clearTimeout(settle);
      settle = setTimeout(() => {
        target = null;
        markCurrent();
      }, 200);
    }

    function goTo(index) {
      target = Math.min(chapters.length - 1, Math.max(0, index));
      chapters[target].scrollIntoView();
      markCurrent();
      settleSoon();
    }

    $("#previous").addEventListener("click", () => goTo(currentIndex() - 1));
    $("#next").addEventListener("click", () => goTo(currentIndex() + 1));

    window.addEventListener("scroll", () => {
      markCurrent();
      settleSoon();
    }, { passive: true });
    for (const type of ["wheel", "touchstart"]) {
      window.addEventListener(type, () => (target = null), { passive: true });
    }

    document.addEventListener("keydown", event => {
      const step = { PageDown: 1, PageUp: -1 }[event.key];
      if (!step || event.altKey || event.ctrlKey || event.metaKey || $("dialog[open]")) return;

      event.preventDefault();
      const index = currentIndex();
      if (target === null) {
        // On short screens, read through a tall chapter before moving to the next one.
        const box = chapters[index].getBoundingClientRect();
        const top = topbar.offsetHeight;
        const hidden = step > 0 ? box.bottom - window.innerHeight : top - box.top;
        if (hidden > 8) {
          window.scrollBy({ top: step * Math.min(hidden, (window.innerHeight - top) * 0.85) });
          return;
        }
      }
      goTo(index + step);
    });

    markCurrent();
  }

  /* Chapter 1: the folder and the tripwire */

  function setupOpening() {
    const stage = $("#stage");
    const svg = $("#stage-wires");
    const folder = $("#folder-body");
    const decoyFile = $("#decoy-file");
    const presenterView = $("#presenter-view");
    const visitorPane = $("#stage-visitor-pane");
    const defenderPane = $("#stage-defender-pane");
    const visitor = $("#stage-visitor");
    const defender = $("#stage-defender");

    const visitorWire = new Wire(svg);
    const defenderWire = new Wire(svg);

    const lab = new Lab();
    const decoy = lab.createTrap({
      label: "Q4 Budget Draft",
      placement: "Sandbox / Finance",
      kind: "env",
      severity: "high",
    });
    const path = new URL(decoy.artifact.url).pathname;
    let run = 0;

    function layout() {
      const revealed = presenterView.checked || stage.classList.contains("tripped");
      const from = sideOf(revealed ? decoyFile : folder, "right", svg);
      visitorWire.connect(from, sideOf(visitorPane, "left", svg));
      defenderWire.connect(from, sideOf(defenderPane, "left", svg));
    }

    /** Loose grey specks: activity that carries no meaning on its own. */
    function scatterNoise(file) {
      if (reducedMotion.matches || !defenderWire.visible) return;
      const from = sideOf(file, "right", svg);
      const reach = sideOf(visitorPane, "left", svg).x - from.x;
      for (let i = 0; i < 22; i++) {
        const speck = Wire.svgNode("circle", { cx: from.x, cy: from.y, r: 1.5 + Math.random() * 2, class: "speck" });
        svg.append(speck);
        const x = reach * (0.2 + Math.random() * 0.7);
        const y = (Math.random() - 0.5) * 220;
        speck
          .animate(
            [
              { transform: "translate(0, 0)", opacity: 0.9 },
              { transform: `translate(${x}px, ${y}px)`, opacity: 0 },
            ],
            { duration: 700 + Math.random() * 700, easing: "ease-out" }
          )
          .finished.then(() => speck.remove());
      }
    }

    function openRoutineFile(button) {
      const name = button.dataset.file;
      stage.classList.remove("tripped");
      layout();
      scatterNoise(button);
      visitor.replaceChildren(
        el("p", { className: "address", textContent: `Sandbox / Finance / ${name}` }),
        el("p", { className: "http-status", textContent: "The file opens." }),
        el("p", { className: "surface-note", textContent: "An ordinary document with ordinary contents." })
      );
      defender.replaceChildren(
        el("p", { className: "noise-title", textContent: "Someone opened it. So what?" }),
        el(
          "ul",
          { className: "noise" },
          ...["a colleague", "the backup job", "the search indexer", "an intruder"].map(who =>
            el("li", { textContent: `Could be ${who}` })
          )
        ),
        el("p", {
          className: "surface-note",
          textContent: "Normal folders are opened all day. Digital Trap records nothing here.",
        })
      );
    }

    function renderHit(event) {
      const digest = toHex(decoy.trap.digest);
      const facts = el("dl", { className: "facts" });
      renderFacts(facts, [
        ["Token digest", `${clipHash(toHex(sha256(decoy.token)))} (computed)`],
        ["traps.digest", `${clipHash(digest)} (match)`],
        ["Observed", `${formatUtc(event.observed)} UTC`],
        ["Method", event.method],
      ]);
      const links = el(
        "ol",
        { className: "mini-chain" },
        ...lab.events.slice(-3).map(e =>
          el("li", { className: e === event ? "newest" : "" }, `#${e.id} `, el("code", { textContent: shortHash(e.entryHash) }))
        )
      );
      defender.replaceChildren(
        el("p", { className: "hit-title" }, "Silent hit: Q4 Budget Draft ", severityBadge("high")),
        facts,
        el("p", { className: "mini-label", textContent: "Audit chain" }),
        links
      );
    }

    async function openDecoy() {
      const current = ++run;
      const { response, event } = lab.request("GET", path);
      stage.classList.add("tripped");
      layout();
      // Opening the file is silent. The request to the URL inside is what trips the wire.
      visitor.replaceChildren(
        el("p", { className: "address", textContent: "Sandbox / Finance / Q4-Budget-Draft.env" }),
        el("p", { className: "http-status", textContent: "They try the link inside." }),
        el("pre", { className: "http-body", textContent: `AUDIT_CALLBACK_URL=http://127.0.0.1:5182${path.slice(0, 13)}…` })
      );
      visitorWire.pluck(10);
      defenderWire.pluck(34);
      await Promise.all([visitorWire.pulse("dim", 1000), defenderWire.pulse("hot", 1000)]);
      if (current !== run) return;
      renderResponse(visitor, {
        method: "GET",
        path,
        response,
        note: "The AUDIT_CALLBACK_URL from the file looks like a dead link.",
      });
      renderHit(event);
      flash(defenderPane);
    }

    folder.addEventListener("click", event => {
      const button = event.target.closest(".file");
      if (!button) return;
      if (button === decoyFile) {
        openDecoy();
      } else {
        run++;
        openRoutineFile(button);
      }
    });
    presenterView.addEventListener("change", () => {
      stage.classList.toggle("revealed", presenterView.checked);
      layout();
    });
    // The browser may restore the checkbox after a reload.
    stage.classList.toggle("revealed", presenterView.checked);
    const observer = new ResizeObserver(layout);
    [stage, visitorPane, defenderPane].forEach(node => observer.observe(node));
  }

  /* Chapter 2: decoy types */

  function setupDecoys() {
    const samples = [
      {
        kind: "url",
        label: "VPN Recovery Link",
        placement: "Sandbox / IT notes",
        severity: "medium",
        trip: "Trips when someone opens the link.",
      },
      {
        kind: "env",
        label: "Q4 Budget Draft",
        placement: "Sandbox / Finance",
        severity: "high",
        trip: "Trips when someone requests AUDIT_CALLBACK_URL.",
      },
      {
        kind: "document",
        label: "Salary Review",
        placement: "Sandbox / HR",
        severity: "high",
        trip: "Trips when the page opens and loads its 1×1 image.",
      },
      {
        kind: "api_key",
        label: "Payroll Export",
        placement: "Sandbox / Integrations",
        severity: "medium",
        trip: "Trips when someone calls the endpoint.",
      },
    ];
    const lab = new Lab();
    for (const sample of samples) Object.assign(sample, lab.createTrap(sample));

    const tablist = $("#kind-tabs");
    const panel = $("#kind-panel");
    let selected = 0;

    const tabs = samples.map((sample, i) => {
      const tab = el("button", { type: "button", id: `kind-${sample.kind}`, textContent: KIND_LABELS[sample.kind] });
      tab.setAttribute("role", "tab");
      tab.setAttribute("aria-controls", "kind-panel");
      tab.addEventListener("click", () => select(i));
      return tab;
    });
    tablist.append(...tabs);

    function showResponse() {
      const { kind, artifact, token } = samples[selected];
      // A throwaway lab gives the same answer without logging a hit: visitors cannot tell the difference.
      const path = new URL(artifact.url).pathname;
      const { response } = new Lab().request("GET", path.replace(token, tokenUrlsafe()));
      const note =
        kind === "api_key"
          ? "Looks like any protected API refusing a bad token."
          : "Looks like any broken link.";
      renderResponse($("#kind-visitor"), { method: "GET", path, response, note });
    }

    function showEvents() {
      const { trap } = samples[selected];
      const rows = lab.events.filter(e => e.trapId === trap.id).slice(-2).reverse();
      $("#kind-events").replaceChildren(
        ...rows.map(e =>
          el(
            "tr",
            {},
            el("td", { textContent: formatUtc(e.observed) }),
            el("td", {}, `${trap.label} `, severityBadge(trap.severity)),
            el("td", {}, el("code", { textContent: e.method })),
            el("td", {}, el("code", { textContent: shortHash(e.entryHash) }))
          )
        )
      );
      if (!rows.length) {
        $("#kind-events").append(el("tr", {}, el("td", { colSpan: 4, textContent: "No hits recorded yet." })));
      }
    }

    function select(index) {
      selected = index;
      tabs.forEach((tab, i) => {
        tab.setAttribute("aria-selected", String(i === index));
        tab.tabIndex = i === index ? 0 : -1;
      });
      const { kind, artifact, trip } = samples[index];
      panel.setAttribute("aria-labelledby", `kind-${kind}`);
      $("#artifact-name").textContent = artifact.filename || "A bare link, no file";
      renderSnippet($("#artifact-content"), artifact.content || artifact.url, artifact.url);
      $("#artifact-hint").textContent = artifact.hint;
      $("#kind-trip").textContent = trip;
      showResponse();
      showEvents();
    }

    tablist.addEventListener("keydown", event => {
      const step = { ArrowRight: 1, ArrowLeft: -1 }[event.key];
      if (!step) return;
      event.preventDefault();
      const index = (selected + step + tabs.length) % tabs.length;
      select(index);
      tabs[index].focus();
    });

    $("#trigger-hit").addEventListener("click", () => {
      lab.request("GET", new URL(samples[selected].artifact.url).pathname);
      showEvents();
      flash($("#kind-defender-pane"));
    });

    select(1);
  }

  /* Chapter 3: what is kept and what is thrown away */

  function setupEvidence() {
    const lab = new Lab();
    const tokenOutput = $("#pipe-token");
    const digestOutput = $("#pipe-digest");
    const discarded = $("#discarded");
    let frame = 0;

    function show(token) {
      tokenOutput.textContent = token;
      digestOutput.textContent = toHex(sha256(token));
    }

    function showEvidence({ token, trap }) {
      const { event } = lab.request("GET", `/d/${token}`);
      const clipped = `${token.slice(0, 10)}…`;
      renderFacts(discarded, [
        ["Raw token", token],
        ["IP address", "127.0.0.1"],
        ["User-Agent", "Mozilla/5.0 (Macintosh; Intel Mac OS X)"],
        ["Cookies", "visitor=8f31c0"],
        ["Query string", "?from=chat"],
        ["Werkzeug log", `"GET /d/${clipped}?from=chat HTTP/1.1" 404 -`],
      ]);
      renderFacts($("#kept"), [
        ["trap_id", String(trap.id)],
        ["observed", `${event.observed} (${formatUtc(event.observed)})`],
        ["method", event.method],
        ["prev_hash", clipHash(toHex(event.prevHash))],
        ["entry_hash", clipHash(toHex(event.entryHash))],
      ]);
    }

    function generate(animated) {
      cancelAnimationFrame(frame);
      const decoy = lab.createTrap({ label: "Evidence sample", placement: "Sandbox" });
      const { token } = decoy;
      if (!animated || reducedMotion.matches) {
        show(token);
        showEvidence(decoy);
        return;
      }

      // Hash every prefix on the way: one more character changes the whole digest.
      const start = performance.now();
      const step = now => {
        const typed = Math.min(token.length, Math.ceil((Math.max(0, now - start) / 1100) * token.length));
        show(token.slice(0, typed));
        if (typed < token.length) {
          frame = requestAnimationFrame(step);
        } else {
          showEvidence(decoy);
          flash(digestOutput);
        }
      };
      frame = requestAnimationFrame(step);
    }

    $("#generate-token").addEventListener("click", () => generate(true));
    generate(false);
  }

  /* Chapter 4: the audit chain */

  function setupChain() {
    const at = (hour, minute, second) => Date.UTC(2026, 11, 25, hour, minute, second) / 1000;
    const lab = new Lab();
    const tokens = ["url", "env", "document", "api_key"].map(
      kind => lab.createTrap({ label: KIND_LABELS[kind], placement: "Sandbox", kind }).token
    );
    lab.recordHit(tokens[0], "HEAD", at(9, 14, 7));
    lab.recordHit(tokens[1], "GET", at(9, 41, 52));
    lab.recordHit(tokens[3], "POST", at(10, 3, 18));
    lab.recordHit(tokens[2], "GET", at(10, 26, 40));

    const second = lab.events[1];
    const original = { method: second.method, observed: second.observed };

    const svg = $("#chain-wires");
    const blocks = $("#chain-blocks");
    const wires = lab.events.slice(1).map(() => new Wire(svg, "live"));

    function hashLine(name, hash, className) {
      return el(
        "p",
        { className: `hash ${className}` },
        el("span", { textContent: name }),
        el("code", { textContent: clipHash(toHex(hash)), title: toHex(hash) })
      );
    }

    function renderBlock(event, brokenId) {
      const mismatch = event.id === brokenId;
      const unverified = brokenId !== null && event.id > brokenId;
      const state = mismatch ? "Mismatch" : unverified ? "Not trusted" : "Verified";
      const edited = key => event === second && event[key] !== original[key];
      const mark = key => (edited(key) ? el("mark", { textContent: event[key] }) : String(event[key]));

      const block = el(
        "li",
        { className: `block ${mismatch ? "mismatch" : unverified ? "unverified" : ""}`.trim() },
        el("p", { className: "block-head" }, el("strong", { textContent: `Event #${event.id}` }), el("span", { textContent: state })),
        hashLine("prev_hash", event.prevHash, "prev"),
        el("p", { className: "payload" }, el("code", {}, `${event.trapId}|`, mark("observed"), "|", mark("method"))),
        el("p", { className: "block-time", textContent: `${formatUtc(event.observed)} UTC` }),
        hashLine("entry_hash", event.entryHash, "entry")
      );
      if (mismatch) {
        block.append(
          hashLine("recomputed", computeEntryHash(event.prevHash, event.trapId, event.observed, event.method), "recomputed")
        );
      } else {
        const note = unverified
          ? `Check stopped at #${brokenId}`
          : event.id === 1
            ? "Starts from 32 zero bytes"
            : `Sealed to #${event.id - 1}`;
        block.append(el("p", { className: "block-note", textContent: note }));
      }
      return block;
    }

    function layout() {
      [...blocks.children].slice(1).forEach((block, i) => {
        const from = sideOf(blocks.children[i].querySelector(".entry"), "right", svg);
        const to = sideOf(block.querySelector(".prev"), "left", svg);
        wires[i].connect(from, to);
      });
    }

    function render() {
      const result = lab.verifyAuditChain();
      const brokenId = result.broken_event_id;
      blocks.replaceChildren(...lab.events.map(event => renderBlock(event, brokenId)));
      wires.forEach((wire, i) => {
        // wires[i] leaves event i + 1.
        const broken = brokenId !== null && i + 1 >= brokenId;
        wire.path.setAttribute("class", `wire ${broken ? "broken" : "live"}`);
      });
      layout();

      $("#verdict").classList.toggle("bad", !result.valid);
      $("#verdict-text").textContent = result.valid
        ? `Audit chain OK (${result.checked}, tip ${result.tip})`
        : `Broken at event #${brokenId}`;
      // The endpoint returns its keys in alphabetical order.
      $("#verdict-json").textContent = JSON.stringify(result, Object.keys(result).sort());

      $("#tamper-method").disabled = second.method !== original.method;
      $("#tamper-time").disabled = second.observed !== original.observed;
      $("#restore-chain").disabled = result.valid;
    }

    function change(values) {
      Object.assign(second, values);
      render();
      wires.slice(1).forEach(wire => wire.pluck(18));
      // The pressed button is now disabled, so hand focus to the opposite action.
      $(values === original ? "#tamper-method" : "#restore-chain").focus({ preventScroll: true });
    }

    $("#tamper-method").addEventListener("click", () => change({ method: "HEAD" }));
    $("#tamper-time").addEventListener("click", () => change({ observed: original.observed - 3600 }));
    $("#restore-chain").addEventListener("click", () => change(original));

    render();
    new ResizeObserver(layout).observe($("#chain-stage"));
  }

  /* Last chapter: a wire that rings when the pointer crosses it */

  function setupEnd() {
    const svg = $("#end-wire");
    const wire = new Wire(svg, "live");
    let previousY = null;

    new ResizeObserver(() => {
      const middle = svg.clientHeight / 2;
      wire.connect({ x: 0, y: middle }, { x: svg.clientWidth, y: middle });
    }).observe(svg);

    $("#end").addEventListener("pointermove", event => {
      const box = svg.getBoundingClientRect();
      const y = event.clientY - (box.top + box.height / 2);
      if (previousY !== null && (previousY < 0) !== (y < 0)) {
        wire.pluck(Math.min(44, 16 + Math.abs(y - previousY)));
      }
      previousY = y;
    });
    $("#open-sandbox").addEventListener("focus", () => wire.pluck(24));
  }

  View.setupAboutDialog();
  setupNavigation();
  setupOpening();
  setupDecoys();
  setupEvidence();
  setupChain();
  setupEnd();
})();
