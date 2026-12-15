const state = document.querySelector("main").dataset;
const live = document.querySelector("#live");
const alertLink = document.querySelector("#alert");
const chainBadge = document.querySelector("#chain-badge");

document.querySelector("#copy")?.addEventListener("click", async event => {
  try {
    await navigator.clipboard.writeText(document.querySelector("#url").textContent);
    event.target.textContent = "Copied";
  } catch {
    event.target.textContent = "Select URL manually";
  }
});

document.querySelector("#verify-btn")?.addEventListener("click", async () => {
  try {
    const res = await fetch("/verify", { cache: "no-store" });
    if (!res.ok) throw new Error();
    const result = await res.json();
    if (result.valid) {
      chainBadge.className = "chain-ok";
      chainBadge.textContent = `Audit chain OK (${result.checked}, tip ${result.tip})`;
    } else {
      chainBadge.className = "chain-bad";
      chainBadge.textContent = `Audit chain broken at event #${result.broken_event_id}`;
    }
  } catch {
    chainBadge.className = "chain-bad";
    chainBadge.textContent = "Chain verification failed";
  }
});

async function refresh() {
  try {
    const res = await fetch("/counts", {
      cache: "no-store",
      signal: AbortSignal.timeout(4000),
    });
    if (res.redirected) return location.replace("/login");
    if (!res.ok) throw new Error();

    const current = await res.json();
    live.textContent = "Monitoring localhost";

    if (current.chain_valid === false) {
      chainBadge.className = "chain-bad";
      chainBadge.textContent = "Audit chain tampering detected";
    }

    const keys = ["total", "pending", "active", "retired"];
    if (keys.some(k => +state[k] !== current[k])) {
      alertLink.hidden = false;
      alertLink.textContent =
        current.total > +state.total
          ? `${current.total - +state.total} new hit(s). Open the event log →`
          : "Registry or review state changed. Refresh view →";
      if (current.total <= +state.total) {
        alertLink.href = location.href.includes("/traps") ? "/?tab=Decoys" : location.href;
      }
      document.title = "Activity · Digital Trap";
    }
  } catch {
    live.textContent = "Connection lost";
  }
  setTimeout(refresh, 2000);
}

setTimeout(refresh, 2000);
