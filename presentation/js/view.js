/* Small DOM helpers shared by the presentation and the sandbox. */
(function (root) {
  "use strict";

  const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");

  function el(tag, props, ...children) {
    const node = Object.assign(document.createElement(tag), props);
    node.append(...children);
    return node;
  }

  /** First 12 and last 4 hex characters, enough to compare two hashes by eye. */
  const clipHash = hex => `${hex.slice(0, 12)}…${hex.slice(-4)}`;

  /** Shorten the 43-character token at the end of a path. */
  const clipPath = path => path.replace(/[^/]{20,}$/, token => `${token.slice(0, 10)}…`);

  const severityBadge = severity =>
    el("span", { className: `sev sev-${severity}`, textContent: severity });

  /** The visitor's side: an address line, a status and a plain body. */
  function renderResponse(target, { method, path, response, note }) {
    const body = response.body.trimEnd() || "No body: a HEAD response carries headers only.";
    target.replaceChildren(
      el("p", { className: "address", textContent: `${method} 127.0.0.1:5182${clipPath(path)}` }),
      el("p", { className: "http-status", textContent: `HTTP ${response.status} ${response.reason}` }),
      el("pre", { className: "http-body", textContent: body })
    );
    if (note) target.append(el("p", { className: "surface-note", textContent: note }));
  }

  /** Fill a <dl> from [name, value] pairs. Values may be strings or nodes. */
  function renderFacts(list, rows) {
    list.replaceChildren(
      ...rows.flatMap(([name, value]) => [el("dt", { textContent: name }), el("dd", {}, value)])
    );
  }

  /** Show an artifact with every copy of its decoy URL highlighted. */
  function renderSnippet(target, content, url) {
    const parts = content.split(url).flatMap((text, i) =>
      i === 0 ? [text] : [el("mark", { textContent: url }), text]
    );
    target.replaceChildren(...parts);
  }

  function flash(node) {
    if (reducedMotion.matches) return;
    node.animate(
      [{ boxShadow: "0 0 0 2px #c6f56f" }, { boxShadow: "0 0 0 2px rgba(198, 245, 111, 0)" }],
      { duration: 900, easing: "ease-out" }
    );
  }

  function setupAboutDialog() {
    const dialog = document.querySelector("#about");
    document.querySelector("#about-open").addEventListener("click", () => dialog.showModal());
  }

  root.View = {
    clipHash,
    el,
    flash,
    reducedMotion,
    renderFacts,
    renderResponse,
    renderSnippet,
    setupAboutDialog,
    severityBadge,
  };
})(globalThis);
