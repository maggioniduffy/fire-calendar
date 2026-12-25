import { monthlySeries, parseMonthKey } from "../charts/dashboard-scales";
import { formatMonth } from "../state/inspectorModel";
import { usePrefs, useT } from "../state/prefs";
import { useSelection } from "../state/SelectionContext";

const Chevron = ({ d }: { d: string }) => (
  <svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <path d={d} />
  </svg>
);

/**
 * Chosen month with previous / next, shared by the Map and Dashboard tabs. Stepping goes through the months of the
 * calendar period and returns the map to single-month mode, as clicking a calendar cell does.
 */
export function MonthStepper() {
  const t = useT();
  const { lang } = usePrefs();
  const { state, dispatch, data } = useSelection();
  const keys = data.status === "ready" ? monthlySeries(data.calendar).map((p) => p.key) : [];
  const at = state.month ? keys.indexOf(state.month) : -1;
  const step = (by: number) => {
    const next = keys[at < 0 ? keys.length - 1 : at + by];
    if (!next) return;
    dispatch({ type: "setMonth", month: next });
    dispatch({ type: "setMapMonth" });
  };
  const chosen = state.month ? parseMonthKey(state.month) : null;
  const s = t.monthStepper;

  return (
    <div className="month-stepper" role="group" aria-label={s.label} data-testid="month-stepper">
      <button type="button" className="btn" onClick={() => step(-1)} disabled={at <= 0} aria-label={s.prev} data-testid="month-prev">
        <Chevron d="M10 3 5 8l5 5" />
      </button>
      <output className="num" aria-live="polite">
        <span aria-hidden="true" data-testid="month-current">
          {state.month ?? "–"}
        </span>
        {chosen && <span className="sr-only">{formatMonth({ year: chosen.year, month: chosen.month }, lang)}</span>}
      </output>
      <button type="button" className="btn" onClick={() => step(1)} disabled={at < 0 || at >= keys.length - 1} aria-label={s.next} data-testid="month-next">
        <Chevron d="m6 3 5 5-5 5" />
      </button>
    </div>
  );
}
