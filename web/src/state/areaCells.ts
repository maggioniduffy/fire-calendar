// Map cells of several areas for the same period (SA8.6), from the published static files.
import { useEffect, useState } from "react";
import { getCells } from "../api/client";
import type { CellsPayload, CellsRequest } from "../api/types";
import { toCellsRequest, type MapPeriod, type SelectionState } from "./selection";

/** The map's request for another area: same period and series. Null until a month is chosen. */
export function cellsRequestFor(state: SelectionState, id: string): CellsRequest | null {
  const body = toCellsRequest(state);
  return body && { ...body, area: undefined, preset: undefined, region: id };
}

export interface AnsweredPeriod {
  period: MapPeriod;
  month: string | null;
}

/** Period as written in the CSV: a month, a continuous range, or the months of a season with its years. */
export function periodText({ period, selection }: Pick<CellsPayload, "period" | "selection">): string {
  if (selection?.kind === "season") return `${selection.years.join("/")} months ${selection.months.join(" ")}`;
  return period.start === period.end ? period.start : `${period.start}/${period.end}`;
}

export interface AreaCells {
  /** Period that `data` answers, which is the previous one while another loads. */
  answered: AnsweredPeriod | null;
  /** Last complete answer; it stays while another month loads. */
  data: CellsPayload[] | null;
  loading: boolean;
  failed: boolean;
  retry: () => void;
}

/** Nothing is requested while `active` is false, and leaving aborts what is in flight. */
export function useAreaCells(state: SelectionState, ids: readonly string[], active: boolean): AreaCells {
  const bodies = ids.map((id) => cellsRequestFor(state, id));
  const key = JSON.stringify(bodies);
  const [answer, setAnswer] = useState<{ key: string; ids: string; data: CellsPayload[]; answered: AnsweredPeriod } | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  // Another area or series drops the previous answer; another period keeps it, dimmed.
  const idKey = `${bodies[0]?.scale}:${ids.join(",")}`;
  useEffect(() => {
    if (!active || bodies.some((b) => b === null)) return;
    const answered = { period: state.mapPeriod, month: state.month };
    const ctl = new AbortController();
    setFailed(null);
    Promise.all(bodies.map((b) => getCells(b!, ctl.signal)))
      .then((data) => !ctl.signal.aborted && setAnswer({ key, ids: idKey, data, answered }))
      .catch(() => !ctl.signal.aborted && setFailed(key));
    return () => ctl.abort();
    // `key` encodes the bodies.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, active, attempt]);
  const shown = answer?.ids === idKey && failed !== key ? answer : null;
  return {
    data: shown?.data ?? null,
    answered: shown?.answered ?? null,
    loading: answer?.key !== key && failed !== key,
    failed: failed === key,
    retry: () => setAttempt((a) => a + 1),
  };
}
