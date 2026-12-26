// Map cells of several areas for the same period (SA8.6), from the published static files.
import { useEffect, useState } from "react";
import { getCells } from "../api/client";
import type { CellsPayload, CellsRequest } from "../api/types";
import { toCellsRequest, type SelectionState } from "./selection";

/** The map's request for another area: same period and series. Null until a month is chosen. */
export function cellsRequestFor(state: SelectionState, id: string): CellsRequest | null {
  const body = toCellsRequest(state);
  return body && { ...body, area: undefined, preset: undefined, region: id };
}

export interface AreaCells {
  /** Last complete answer; it stays while another month loads. */
  data: CellsPayload[] | null;
  loading: boolean;
  failed: boolean;
  retry: () => void;
}

export function useAreaCells(state: SelectionState, ids: readonly string[]): AreaCells {
  const bodies = ids.map((id) => cellsRequestFor(state, id));
  const key = JSON.stringify(bodies);
  const [answer, setAnswer] = useState<{ key: string; ids: string; data: CellsPayload[] } | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const idKey = ids.join(",");
  useEffect(() => {
    if (bodies.some((b) => b === null)) return;
    const ctl = new AbortController();
    setFailed(null);
    Promise.all(bodies.map((b) => getCells(b!, ctl.signal)))
      .then((data) => !ctl.signal.aborted && setAnswer({ key, ids: idKey, data }))
      .catch(() => !ctl.signal.aborted && setFailed(key));
    return () => ctl.abort();
    // `key` encodes the bodies.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, attempt]);
  return {
    data: answer?.ids === idKey && failed !== key ? answer.data : null,
    loading: answer?.key !== key && failed !== key,
    failed: failed === key,
    retry: () => setAttempt((a) => a + 1),
  };
}
