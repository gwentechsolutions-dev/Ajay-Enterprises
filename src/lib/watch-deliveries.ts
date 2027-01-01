import { createClient } from "./supabase/client";

// Realtime messages are hints only. Authoritative state comes from permission-checked GETs.
export function watchDeliveries(pending: () => string[], refresh: () => Promise<void>) {
  let stopped = false;
  let running = false;
  let queued = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let off = () => {};

  async function check() {
    if (stopped || document.hidden) return;
    if (running) { queued = true; return; }
    running = true;
    try {
      const res = await fetch("/api/v1/delivery-notes?pendingOnly=1", {
        cache: "no-store", signal: AbortSignal.timeout(8000),
      });
      if (!res.ok || stopped) return;
      const { ids } = await res.json();
      if (!Array.isArray(ids) || stopped) return;
      const active = new Set(ids);
      const local = pending();
      if (local.length !== active.size || local.some(id => !active.has(id))) await refresh();
    } catch {
      // Retry on the next tick or reconnect, keeping the current list visible.
    } finally {
      running = false;
      if (queued) { queued = false; schedule(); }
    }
  }

  function schedule() {
    if (stopped || document.hidden || timer !== undefined) return;
    timer = setTimeout(() => { timer = undefined; void check(); }, 200);
  }
  try {
    const client = createClient();
    const channel = client.channel("inventra-deliveries")
      .on("broadcast", { event: "changed" }, schedule)
      .subscribe(status => { if (status === "SUBSCRIBED") schedule(); });
    off = () => { void client.removeChannel(channel); };
  } catch {
    // A blocked WebSocket must not disable reconciliation.
  }
  const interval = setInterval(() => { if (pending().length) schedule(); }, 10000);
  window.addEventListener("online", schedule);
  window.addEventListener("focus", schedule);
  document.addEventListener("visibilitychange", schedule);
  return () => {
    stopped = true;
    clearInterval(interval);
    clearTimeout(timer);
    window.removeEventListener("online", schedule);
    window.removeEventListener("focus", schedule);
    document.removeEventListener("visibilitychange", schedule);
    off();
  };
}
