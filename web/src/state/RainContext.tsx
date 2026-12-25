import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { postRain } from "../api/client";
import { ApiError } from "../api/errors";
import type { RainPayload } from "../api/types";
import { toRainRequest } from "./selection";
import { useSelection } from "./SelectionContext";

export type RainState =
  | { status: "loading" }
  | { status: "ready"; rain: RainPayload }
  /** This deployment publishes no rainfall (old export, or the API has no table): nothing is shown. */
  | { status: "unavailable" }
  | { status: "error" };

const Ctx = createContext<RainState>({ status: "unavailable" });

/**
 * One /rain request per area (it covers the whole period: month and series do not refetch), aborted when the area
 * changes. Answers are kept for the session; failures are not, so returning to the area asks again.
 */
export function RainProvider({ children }: { children: ReactNode }) {
  const { state } = useSelection();
  const body = toRainRequest(state);
  const key = JSON.stringify(body);
  const [cache, setCache] = useState<ReadonlyMap<string, RainState>>(() => new Map());
  const [failed, setFailed] = useState<string | null>(null);
  const known = cache.has(key);

  useEffect(() => {
    if (known) return;
    const ctl = new AbortController();
    const keep = (value: RainState) => setCache((c) => new Map(c).set(key, value));
    setFailed(null);
    postRain(body, ctl.signal)
      .then((rain) => keep({ status: "ready", rain }))
      .catch((e: unknown) => {
        if (ctl.signal.aborted) return;
        if (e instanceof ApiError && (e.status === 404 || e.status === 503)) keep({ status: "unavailable" });
        else setFailed(key);
      });
    return () => ctl.abort();
    // `key` encodes the body.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, known]);

  const value: RainState = cache.get(key) ?? { status: failed === key ? "error" : "loading" };
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export const useRain = (): RainState => useContext(Ctx);
