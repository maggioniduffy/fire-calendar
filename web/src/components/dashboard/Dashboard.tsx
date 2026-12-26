import { useMemo, useState } from "react";
import { parseMonthKey } from "../../charts/dashboard-scales";
import { format, periodMonths } from "../../i18n";
import { hasEarlyViirsEq } from "../../state/monthStatus";
import { usePrefs, useT } from "../../state/prefs";
import { useNotes } from "../../state/notes";
import { useRain } from "../../state/RainContext";
import { useSelection } from "../../state/SelectionContext";
import { NotesBody, NotesButton } from "../Notes";
import { useNumberFormat } from "./Axes";
import { AnomalyChart } from "./AnomalyChart";
import { BurnedChart } from "./BurnedChart";
import { LinkContext, type Hover, type MonthLink } from "./link";
import { MonthlyChart } from "./MonthlyChart";
import { RainChart } from "./RainChart";
import { SeasonChart } from "./SeasonChart";
import { YearlyChart } from "./YearlyChart";
import "./dashboard.css";

/**
 * Dashboard tab (SA4.8): charts of the selected area built only from the /calendar and /stats payloads.
 * Not shown because no payload provides them yet: day/night split and FRP distribution, ENSO phase.
 */
export function Dashboard() {
  const t = useT();
  const { lang } = usePrefs();
  const fmt = useNumberFormat();
  const { state, dispatch, data } = useSelection();
  const [hover, setHover] = useState<Hover | null>(null);
  const rain = useRain();
  const notes = useNotes();

  const link = useMemo<MonthLink>(
    () => ({
      hover,
      setHover,
      selected: state.month ? parseMonthKey(state.month) : null,
      select: (key) => dispatch({ type: "setMonth", month: key }),
    }),
    [hover, state.month, dispatch],
  );

  if (data.status === "loading") return <p className="muted">{t.dashboard.loading}</p>;
  if (data.status === "error") return <p role="alert">{t.dashboard.error}</p>;

  const { calendar: cal, stats, statsPending } = data;
  const d = t.dashboard;
  // Short line once, under the total; the full text goes in its notes and in every PNG.
  const source = `${d.source}: ${cal.meta.source} · ${d.period}: ${cal.meta.period.replace("/", " – ")} · ${d.series}: ${d.seriesNames[cal.scale]}`;
  const shortLine = `${format(t.shortSource, periodMonths(cal.meta.period))} · ${format(d.seriesLine, { name: d.seriesNames[cal.scale] })}`;
  const line = { short: shortLine, full: source, shared: true };
  const kf = stats.key_figures;
  const earlyViirs = hasEarlyViirsEq(cal.scale, cal.months);
  return (
    <LinkContext.Provider value={link}>
      <div className="dashboard-body" aria-label={d.label} data-testid="dashboard">
        <div className="dash-summary">
          <div className="notes-head">
            <p className="dash-total-label muted">{d.total}</p>
            <NotesButton state={notes} of={d.total} testId="dashboard-notes" />
          </div>
          <p className="dash-total num" data-testid="dashboard-total">
            {fmt(kf.total, 0)}
          </p>
          <p className="dash-source muted num" data-testid="dashboard-source-short">
            {shortLine}
          </p>
          {kf.includes_estimated && (
            <p className="muted" data-testid="dashboard-estimated">
              {format(d.estimatedIncluded, { n: fmt(kf.estimated_months) })}
            </p>
          )}
          <NotesBody state={notes}>
            <p className="dash-note muted num">
              {format(d.totalDetail, { cells: fmt(cal.n_cells), start: cal.period.start, end: cal.period.end })}
            </p>
            {kf.includes_estimated && <p className="dash-note muted">{lang === "es" ? cal.meta.estimated_note_es : cal.meta.estimated_note_en}</p>}
            <p className="dash-source muted" data-testid="dashboard-source">
              {source}
            </p>
          </NotesBody>
        </div>
        <div className="dash-grid">
          <MonthlyChart cal={cal} source={line} earlyViirs={earlyViirs} wide={rain.status !== "unavailable"} />
          <RainChart cal={cal} rain={rain} />
          <YearlyChart cal={cal} source={line} earlyViirs={earlyViirs} />
          <SeasonChart cal={cal} stats={stats} source={line} pending={statsPending} />
          <AnomalyChart cal={cal} stats={stats} source={line} pending={statsPending} />
        </div>
        <BurnedChart cal={cal} />
      </div>
    </LinkContext.Provider>
  );
}
