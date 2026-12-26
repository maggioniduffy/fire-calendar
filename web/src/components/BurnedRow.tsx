import { useBurned } from "../api/burned";
import { format } from "../i18n";
import { burnedMonth, formatKm2, formatShare, medianOf } from "../state/burnedModel";
import { useNotes } from "../state/notes";
import { usePrefs, useT } from "../state/prefs";
import { toRequest } from "../state/selection";
import { useSelection } from "../state/SelectionContext";
import { NotesBody, NotesButton } from "./Notes";

/** Inspector block (SA8.7): burned area of the chosen month and its median, apart from the hot-spot figures. */
export function BurnedRow() {
  const t = useT();
  const b = t.burned;
  const { lang } = usePrefs();
  const { state } = useSelection();
  const data = useBurned(toRequest(state));
  const month = state.month;
  const notes = useNotes();

  const shell = (body: React.ReactNode, stateName: string) => (
    <div className="burned-row" data-testid="burned-row" data-state={stateName}>
      {body}
    </div>
  );
  const message = (text: string, stateName: string) =>
    shell(
      <>
        <dl className="rows figures">
          <div className="row">
            <dt>{b.row}</dt>
            <dd className="num">—</dd>
          </div>
        </dl>
        <p className={stateName === "error" ? "field-error" : "muted"} data-testid="burned-status">
          {text}
        </p>
      </>,
      stateName,
    );

  if (data.status === "unpublished") return message(b.unpublished, "unpublished");
  if (data.status === "error") return message(b.error, "error");
  if (data.status === "loading" || !month) return message(b.loading, "loading");

  const p = data.payload;
  if (p.land_km2 === 0) return message(b.noLand, "no-land");
  const m = burnedMonth(p, month);
  const median = medianOf(p, month);
  const status =
    m.state === "not_yet"
      ? format(b.notYet, { end: p.period.end })
      : m.state === "no_data"
        ? b.noData
        : m.state === "no_value"
          ? format(b.noValue, { pct: formatShare(m.unmapped ?? 0, lang) })
          : m.state === "partial"
            ? format(b.partial, { pct: formatShare(m.unmapped ?? 0, lang) })
            : null;
  return shell(
    <>
      <dl className="rows figures">
        <div className="row">
          <dt>{b.row}</dt>
          <dd className="num">
            <span className="unit" data-testid="fig-burned">
              {m.km2 === null ? "—" : `${formatKm2(m.km2, lang)} km²`}
            </span>{" "}
            <span className="unit" data-testid="fig-burned-median">
              · {format(b.median, { v: median === null ? "—" : `${formatKm2(median, lang)} km²` })}
            </span>
          </dd>
        </div>
      </dl>
      {status && (
        <p className="muted" data-testid="burned-status">
          {status}
        </p>
      )}
      <div className="notes-head">
        <p className="muted num source-short" data-testid="burned-source">
          {format(b.source, { start: p.period.start, end: p.period.end })}
        </p>
        <NotesButton state={notes} of={b.row} testId="burned-notes" />
      </div>
      <NotesBody state={notes}>
        <p className="muted" data-testid="burned-caveat">
          {b.caveat}
        </p>
        <p className="muted">{format(b.medianYears, { years: p.meta.median_years })}</p>
      </NotesBody>
    </>,
    m.state,
  );
}
