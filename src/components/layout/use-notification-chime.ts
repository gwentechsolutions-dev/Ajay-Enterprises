"use client";

import { useEffect, useRef, useState } from "react";
import { collectAlerts, playChime } from "@/lib/notification-chime";

function stored(key: string) {
  try { return localStorage.getItem(key); } catch { return null; }
}

function save(key: string, value: string) {
  try { localStorage.setItem(key, value); } catch { /* Private browsing may restrict storage. */ }
}

export function useNotificationChime(userId: string, ids: string[] | null, read: Set<string>) {
  const key = "inventra:chime:" + userId;
  const audio = useRef<AudioContext | null>(null);
  const seen = useRef<Set<string> | null>(null);
  const enabled = useRef(true);
  const [soundOn, setSoundOn] = useState(true);

  function setEnabled(on: boolean) {
    enabled.current = on;
    setSoundOn(on);
    if (!on && audio.current) {
      void audio.current.close().catch(() => {});
      audio.current = null;
    }
  }

  // Unlock only during a user gesture. Never queue a missed alert for later.
  function unlock() {
    if (!enabled.current || audio.current?.state === "running") return;
    try {
      const Audio = window.AudioContext ?? (window as any).webkitAudioContext;
      if (!Audio) return;
      const context = audio.current ?? new Audio();
      audio.current = context;
      if (context.state !== "running") void context.resume().catch(() => {});
    } catch { /* Visual notifications remain available. */ }
  }

  useEffect(() => {
    seen.current = null;
    setEnabled(stored(key) !== "off");
    function sync(event: StorageEvent) {
      if (event.key === key) setEnabled(event.newValue !== "off");
    }
    window.addEventListener("storage", sync);
    window.addEventListener("click", unlock, true);
    window.addEventListener("keydown", unlock, true);
    return () => {
      window.removeEventListener("storage", sync);
      window.removeEventListener("click", unlock, true);
      window.removeEventListener("keydown", unlock, true);
      void audio.current?.close().catch(() => {});
      audio.current = null;
    };
  }, [key]);

  useEffect(() => {
    if (!ids) return;
    const next = collectAlerts(seen.current, ids, read, enabled.current);
    seen.current = next.seen;
    if (!next.fresh.length) return;
    const context = audio.current;
    if (!context || context.state !== "running") return;
    const historyKey = key + ":played";
    function ring() {
      if (!enabled.current || !context || context !== audio.current || context.state !== "running") return;
      const played = new Set<string>();
      try {
        const saved = JSON.parse(stored(historyKey) ?? "[]");
        if (Array.isArray(saved)) for (const id of saved) played.add(id);
      } catch { /* Recover from malformed browser data. */ }
      if (next.fresh.every(id => played.has(id))) return;
      for (const id of next.fresh) played.add(id);
      save(historyKey, JSON.stringify([...played].slice(-1000)));
      playChime(context);
    }
    // Serialize claims across tabs when supported.
    if (navigator.locks) void navigator.locks.request(historyKey, ring).catch(() => {});
    else ring();
  }, [key, ids, read]);

  function toggle() {
    const on = !enabled.current;
    setEnabled(on);
    save(key, on ? "on" : "off");
    if (on) unlock();
  }
  return { soundOn, toggle };
}
