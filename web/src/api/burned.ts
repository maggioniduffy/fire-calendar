// Burned area (SA8.7): POST /burned, or `burned/{id}.json` in static mode. One request per area, shared by the
// inspector row and the Dashboard chart and aborted when nothing shows that area any more.
import { useCallback, useSyncExternalStore } from "react";
import { BASE_URL, STATIC_MODE } from "./client";
import { ApiError } from "./errors";
import { staticClient } from "./staticData";
import type { CalendarRequest } from "./types";

export type BurnedFlag = "partial" | "no_value" | "no_data" | null;

export interface BurnedPayload {
  meta: {
    source: string;
    product: string;
    doi: string;
    url: string;
    median_years: string;
    note_es: string;
    note_en: string;
  };
  n_cells: number;
  land_km2: number;
  period: { start: string; end: string };
  /** One entry per month from `period.start` to `period.end`. */
  km2: (number | null)[];
  unmapped: (number | null)[];
  flags: BurnedFlag[];
  /** Median of each calendar month, January first. */
  median: (number | null)[];
}

export type BurnedData =
  | { status: "loading" }
  | { status: "error" }
  | { status: "unpublished" }
  | { status: "ready"; payload: BurnedPayload };

export type BurnedArea = Pick<CalendarRequest, "area" | "preset" | "region">;

const UNPUBLISHED: BurnedData = { status: "unpublished" };

export async function fetchBurned(area: BurnedArea, signal: AbortSignal): Promise<BurnedData> {
  let res: Response;
  if (STATIC_MODE) {
    const manifest = (await staticClient.manifest(signal)) as { burned?: { available: boolean } };
    if (!manifest.burned?.available || !area.region) return UNPUBLISHED;
    const root = String(import.meta.env.VITE_DATA_URL).replace(/\/+$/, "");
    res = await fetch(`${root}/burned/${area.region}.json`, { signal });
    // Static hosts may answer a missing file with index.html and status 200.
    if (res.status === 404 || res.headers.get("Content-Type")?.startsWith("text/html")) return UNPUBLISHED;
  } else {
    res = await fetch(`${BASE_URL}/burned`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(area),
      signal,
    });
    // 503: the server has no table; 404: a server without the route.
    if (res.status === 503 || res.status === 404) return UNPUBLISHED;
  }
  if (!res.ok) throw new ApiError(res.status, null);
  return { status: "ready", payload: (await res.json()) as BurnedPayload };
}

interface Entry {
  data: BurnedData;
  ctl: AbortController;
  listeners: Set<() => void>;
}

const LOADING: BurnedData = { status: "loading" };

export function createBurnedStore(load: typeof fetchBurned) {
  const cache = new Map<string, Entry>();
  const start = (key: string): Entry => {
    const entry: Entry = { data: LOADING, ctl: new AbortController(), listeners: new Set() };
    cache.set(key, entry);
    const set = (data: BurnedData) => {
      if (entry.ctl.signal.aborted) return;
      entry.data = data;
      for (const l of entry.listeners) l();
    };
    load(JSON.parse(key) as BurnedArea, entry.ctl.signal).then(set, () => set({ status: "error" }));
    return entry;
  };
  return {
    get: (key: string): BurnedData => cache.get(key)?.data ?? LOADING,
    subscribe(key: string, listener: () => void): () => void {
      const entry = cache.get(key) ?? start(key);
      entry.listeners.add(listener);
      return () => {
        entry.listeners.delete(listener);
        // Deferred: a re-subscription in the same tick (React StrictMode, a re-render) keeps the request.
        queueMicrotask(() => {
          if (entry.listeners.size || cache.get(key) !== entry) return;
          // Answers are kept; a pending or failed request is dropped, so coming back asks again.
          if (entry.data.status === "loading" || entry.data.status === "error") {
            entry.ctl.abort();
            cache.delete(key);
          }
        });
      };
    },
  };
}

const store = createBurnedStore(fetchBurned);

/** Burned area of the area of a /calendar request (scale, period and month do not change it). */
export function useBurned(request: CalendarRequest): BurnedData {
  const { area, preset, region } = request;
  const key = JSON.stringify({ area, preset, region });
  const subscribe = useCallback((listener: () => void) => store.subscribe(key, listener), [key]);
  return useSyncExternalStore(subscribe, () => store.get(key));
}
