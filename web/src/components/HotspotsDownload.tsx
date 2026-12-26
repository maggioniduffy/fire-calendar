import { useEffect, useRef, useState } from "react";
import { saveBlob } from "../api/download";
import { hotspotsCsv, MAX_CSV_MONTHS } from "../api/hotspots";
import { TooManyMonthsError } from "../api/staticClient";
import { getCatalog, staticClient } from "../api/staticData";
import type { CellsRequest } from "../api/types";
import { format, formatNumber } from "../i18n";
import { formatCount } from "../state/inspectorModel";
import { usePrefs, useT } from "../state/prefs";
import { useSelection } from "../state/SelectionContext";

type State =
  | { kind: "idle" }
  | { kind: "running"; done: number; total: number }
  | { kind: "done"; count: number; months: string[]; missing: string[] }
  | { kind: "tooMany"; months: number }
  | { kind: "cancelled" }
  | { kind: "error" };

/** Text of the `period` column: the month, the range, or the season's months and years. */
function periodText(req: CellsRequest): string {
  if (req.month) return req.month;
  if (req.start) return `${req.start}/${req.end}`;
  return `months ${req.months!.join(" ")} of ${req.years![0]}-${req.years![1]}`;
}

function fileName(req: CellsRequest): string {
  const period = req.month ?? (req.start ? `${req.start}_${req.end}` : `season_${req.months!.join("-")}_${req.years!.join("-")}`);
  return `firecal_detections_${req.region}_${period}.csv`;
}

/** Hot-spot CSV of the published version (SA8.8), built from the 5 degree tiles with progress and cancel. */
export function HotspotsDownload({ request }: { request: CellsRequest }) {
  const t = useT();
  const { lang } = usePrefs();
  const { data } = useSelection();
  const [state, setState] = useState<State>({ kind: "idle" });
  const running = useRef<AbortController | null>(null);

  useEffect(() => () => running.current?.abort(), []);

  const start = async () => {
    const ctl = new AbortController();
    running.current = ctl;
    setState({ kind: "running", done: 0, total: 0 });
    try {
      const found = await staticClient.getHotspots(request, ctl.signal, (done, total) => {
        if (!ctl.signal.aborted) setState({ kind: "running", done, total });
      });
      const source = `${getCatalog()?.manifest.detections?.source ?? "NASA FIRMS"}; phase-1 filters applied`;
      const csv = hotspotsCsv(found, source, periodText(request));
      saveBlob(new Blob([csv], { type: "text/csv;charset=utf-8" }), fileName(request));
      setState({ kind: "done", count: found.points.length, months: found.months.map((m) => m.month), missing: found.missing });
    } catch (e) {
      if (ctl.signal.aborted) setState({ kind: "cancelled" });
      else if (e instanceof TooManyMonthsError) setState({ kind: "tooMany", months: e.months });
      else setState({ kind: "error" });
    }
  };

  // The figure the map shows for the same months: the calendar values of the series, null when one is missing.
  const mapTotal = (months: string[]): number | null => {
    if (data.status !== "ready") return null;
    const scale = request.scale ?? "viirs_eq";
    let sum = 0;
    for (const ym of months) {
      const value = data.calendar.months.find((r) => r.year === Number(ym.slice(0, 4)) && r.month === Number(ym.slice(5)))?.[scale];
      if (value === null || value === undefined) return null;
      sum += value;
    }
    return sum;
  };

  return (
    <div className="stack" data-testid="hotspots-download">
      <div className="actions">
        <button type="button" className="btn primary" disabled={state.kind === "running"} data-testid="download-detections" onClick={() => void start()}>
          {state.kind === "running" ? t.download.working : t.download.detections}
        </button>
        {state.kind === "running" && (
          <button type="button" className="btn" data-testid="download-cancel" onClick={() => running.current?.abort()}>
            {t.download.cancel}
          </button>
        )}
      </div>
      {state.kind === "running" && state.total > 0 && (
        <div className="stack">
          <progress className="progress" max={state.total} value={state.done} aria-label={t.download.detections} />
          <p className="muted num" data-testid="download-progress">
            {format(t.download.progress, { done: state.done, total: state.total })}
          </p>
        </div>
      )}
      <div role="status" className="stack">
        {state.kind === "done" && (
          <p className="muted" data-testid="hotspots-summary">
            {format(t.download.hotspotsDone, {
              n: formatNumber(state.count, lang),
              total: formatCount(mapTotal(state.months), lang),
              scale: t.series[request.scale ?? "viirs_eq"],
            })}
          </p>
        )}
        {state.kind === "done" && state.missing.length > 0 && (
          <p className="muted num" data-testid="hotspots-missing">
            {format(t.download.hotspotsMissing, { months: state.missing.join(", ") })}
          </p>
        )}
        {state.kind === "tooMany" && (
          <p className="muted" data-testid="hotspots-too-many">
            {format(t.download.tooMany, { max: MAX_CSV_MONTHS, n: state.months })}
          </p>
        )}
        {state.kind === "cancelled" && <p className="muted" data-testid="hotspots-cancelled">{t.download.cancelled}</p>}
        {state.kind === "error" && <p className="muted" data-testid="hotspots-error">{t.download.error}</p>}
      </div>
    </div>
  );
}
