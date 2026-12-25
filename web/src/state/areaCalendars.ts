// Calendars of several areas (SA8.6), from the published static files: cached, a few at a time, abortable.
import { useEffect, useMemo, useState } from "react";
import { createStaticClient } from "../api/staticClient";
import type { ApiScale, CalendarPayload } from "../api/types";

export const MAX_PARALLEL = 6;

export type Fetcher = (id: string, scale: ApiScale, signal: AbortSignal) => Promise<CalendarPayload>;

/** A client of its own per request, so the caller's signal stops the transfer (the shared client's cache cannot). */
const fromStatic: Fetcher = (id, scale, signal) =>
  createStaticClient(import.meta.env.VITE_DATA_URL ?? "", (url) => fetch(url, { signal })).postCalendar({ region: id, scale }, signal);

export function createCalendarStore(fetcher: Fetcher, limit = MAX_PARALLEL) {
  const cache = new Map<string, CalendarPayload>();
  let running = 0;
  const waiting: (() => void)[] = [];
  const release = () => {
    running--;
    waiting.shift()?.();
  };
  return {
    peek: (id: string, scale: ApiScale) => cache.get(`${scale}/${id}`),
    async load(id: string, scale: ApiScale, signal: AbortSignal): Promise<CalendarPayload> {
      const key = `${scale}/${id}`;
      while (running >= limit && !cache.has(key)) await new Promise<void>((r) => waiting.push(r));
      const hit = cache.get(key);
      if (hit || signal.aborted) {
        // Hand the free slot on: this caller does not use it.
        if (running < limit) waiting.shift()?.();
        if (hit) return hit;
        throw signal.reason;
      }
      running++;
      try {
        const value = await fetcher(id, scale, signal);
        cache.set(key, value);
        return value;
      } finally {
        release();
      }
    },
  };
}

const store = createCalendarStore(fromStatic);

export interface Calendars {
  data: Map<string, CalendarPayload>;
  failed: string[];
  /** Areas still to be answered. */
  pending: number;
  retry: () => void;
}

/** Calendars of `ids`; nothing is requested while `active` is false, and leaving aborts what is in flight. */
export function useAreaCalendars(ids: readonly string[], scale: ApiScale, active: boolean): Calendars {
  const key = `${scale}:${ids.join(",")}`;
  const [state, setState] = useState<{ version: number; failed: { key: string; ids: string[] } }>({ version: 0, failed: { key: "", ids: [] } });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!active) return;
    const ctl = new AbortController();
    setState((s) => ({ ...s, failed: { key, ids: [] } }));
    for (const id of ids) {
      if (store.peek(id, scale)) continue;
      store
        .load(id, scale, ctl.signal)
        .then(() => !ctl.signal.aborted && setState((s) => ({ ...s, version: s.version + 1 })))
        .catch(() => {
          if (!ctl.signal.aborted) setState((s) => ({ ...s, failed: { key, ids: [...s.failed.ids.filter((x) => x !== id), id] } }));
        });
    }
    return () => ctl.abort();
    // `key` encodes ids and scale.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, active, attempt]);

  return useMemo(() => {
    const data = new Map<string, CalendarPayload>();
    for (const id of ids) {
      const hit = store.peek(id, scale);
      if (hit) data.set(id, hit);
    }
    const failed = state.failed.key === key ? state.failed.ids.filter((id) => !data.has(id)) : [];
    return { data, failed, pending: ids.length - data.size - failed.length, retry: () => setAttempt((a) => a + 1) };
    // `state.version` says the store changed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, state]);
}

/**
 * True once the element comes within 300 px of being seen, and false again when its tab is hidden.
 * The Dashboard scrolls by itself on wide screens and with the page on narrow ones.
 */
export function useNear(): [(el: HTMLElement | null) => void, boolean] {
  const [el, setEl] = useState<HTMLElement | null>(null);
  const [near, setNear] = useState(false);
  useEffect(() => {
    if (!el) return;
    if (typeof IntersectionObserver === "undefined") return setNear(true);
    let io: IntersectionObserver;
    const watch = () => {
      io?.disconnect();
      const panel = el.closest<HTMLElement>(".dashboard");
      const root = panel && getComputedStyle(panel).overflowY === "auto" ? panel : null;
      io = new IntersectionObserver(
        ([entry]) => {
          if (entry.isIntersecting) setNear(true);
          else if (!entry.boundingClientRect.width) setNear(false);
        },
        { root, rootMargin: "300px 0px" },
      );
      io.observe(el);
    };
    watch();
    const narrow = window.matchMedia?.("(max-width: 800px)");
    narrow?.addEventListener("change", watch);
    return () => {
      io.disconnect();
      narrow?.removeEventListener("change", watch);
    };
  }, [el]);
  return [setEl, near];
}
