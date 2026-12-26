import { useMemo, useState } from "react";
import { getCatalog } from "../../api/staticData";
import { downloadCsv } from "../../charts/dashboard-export";
import { toCsv } from "../../charts/dashboard-scales";
import { format, periodMonths } from "../../i18n";
import { useAreaCalendars, useNear } from "../../state/areaCalendars";
import { NO_VALUE } from "../../state/inspectorModel";
import { useNotes } from "../../state/notes";
import { usePrefs, useT } from "../../state/prefs";
import { DEFAULT_SORT, densityOf, monthValue, nextSort, sortRows, yearValue, type RankRow, type SortKey } from "../../state/ranking";
import { provinceIdOf, provincesOf } from "../../state/regionPicker";
import { apiScale } from "../../state/selection";
import { useSelection } from "../../state/SelectionContext";
import { NotesBody, NotesButton } from "../Notes";

const COLUMNS: readonly { key: SortKey; label: "province" | "count" | "density" | "ratio" }[] = [
  { key: "name", label: "province" },
  { key: "value", label: "count" },
  { key: "density", label: "density" },
  { key: "ratio", label: "ratio" },
];

/** The 24 provinces for the chosen month or its year (SA8.6). */
export function RankingCard() {
  const t = useT();
  const r = t.areas.ranking;
  const { lang } = usePrefs();
  const { state, dispatch } = useSelection();
  const catalog = getCatalog();
  const areas = useMemo(() => catalog?.areas ?? [], [catalog]);
  const provinces = useMemo(() => provincesOf(areas), [areas]);
  const ids = useMemo(() => provinces.map((p) => p.id), [provinces]);
  const [byYear, setByYear] = useState(false);
  const [sort, setSort] = useState(DEFAULT_SORT);
  const [ref, near] = useNear();
  const notes = useNotes();
  const scale = apiScale(state.scale);
  const calendars = useAreaCalendars(ids, scale, near);

  const month = state.month;
  const year = month ? Number(month.slice(0, 4)) : null;
  const rows: RankRow[] = useMemo(
    () =>
      provinces.map((p) => {
        const cal = calendars.data.get(p.id);
        const data = cal && month ? (byYear ? yearValue(cal, scale, Number(month.slice(0, 4))) : monthValue(cal, scale, month)) : null;
        return { id: p.id, name: p.name, areaKm2: p.area_km2, data };
      }),
    [provinces, calendars.data, month, byYear, scale],
  );
  const sorted = useMemo(() => sortRows(rows, sort), [rows, sort]);
  const settled = calendars.pending === 0 && calendars.data.size > 0;
  const currentProvince = state.area.kind === "region" ? provinceIdOf(areas, state.area.id) : null;
  const partial = byYear ? rows.find((x) => x.data?.partialYear)?.data : undefined;
  const flagged = rows.some((x) => x.data?.estimated || x.data?.provisional);
  const meta = calendars.data.values().next().value?.meta;
  // A fixed number of decimals keeps the columns aligned.
  const num = (v: number | null | undefined, digits: number) =>
    v === null || v === undefined ? NO_VALUE : new Intl.NumberFormat(lang, { minimumFractionDigits: digits, maximumFractionDigits: digits, useGrouping: "always" }).format(v);

  const exportCsv = () => {
    const header = ["province_id", "province", "period", "series", "hot_spots", "area_km2", "hot_spots_per_1000_km2", "own_median", "ratio_to_median", "n_months", "estimated", "provisional", "source"];
    const period = byYear ? year : month;
    const body = sorted.map((x) => [
      x.id, x.name, period, scale, x.data?.value, x.areaKm2, densityOf(x), x.data?.median, x.data?.ratio,
      x.data?.nMonths, x.data?.estimated, x.data?.provisional, meta ? `${meta.source} (${meta.period})` : "",
    ]);
    downloadCsv(toCsv(header, body), `firecal-ranking-${period}-${scale}.csv`);
  };

  return (
    <section className="dash-chart areas-card" ref={ref} aria-labelledby="ranking-title" data-testid="ranking">
      <header className="dash-chart-head">
        <h2 id="ranking-title" className="dash-chart-title">
          {r.title}
        </h2>
        <div className="dash-export">
          <NotesButton state={notes} of={r.title} testId="ranking-notes" />
          {catalog && settled && (
            <button type="button" className="btn" onClick={exportCsv} aria-label={r.downloadCsv} data-testid="ranking-csv">
              {r.csv}
            </button>
          )}
        </div>
      </header>
      {!catalog ? (
        <p data-testid="ranking-unavailable">{t.areas.unavailable}</p>
      ) : (
        <>
          {meta && (
            <p className="dash-source muted num" data-testid="ranking-source">
              {format(t.shortSource, periodMonths(meta.period))} · {format(t.dashboard.seriesLine, { name: t.dashboard.seriesNames[scale] })}
            </p>
          )}
          {month && (
            <div className="segmented cmp-segmented" role="group" aria-label={r.period}>
              <button type="button" aria-pressed={!byYear} onClick={() => setByYear(false)} data-testid="ranking-month">
                {format(r.month, { month })}
              </button>
              <button type="button" aria-pressed={byYear} onClick={() => setByYear(true)} data-testid="ranking-year">
                {format(r.year, { year: year! })}
              </button>
            </div>
          )}
          {calendars.pending > 0 && (
            <p className="muted" role="status">
              {format(t.areas.loading, { done: ids.length - calendars.pending, total: ids.length })}
            </p>
          )}
          {calendars.failed.length > 0 && (
            <p role="alert" data-testid="ranking-failed">
              {format(t.areas.failed, { names: provinces.filter((p) => calendars.failed.includes(p.id)).map((p) => p.name).join(", ") })}{" "}
              <button type="button" className="btn" onClick={calendars.retry}>
                {t.areas.retry}
              </button>
            </p>
          )}
          {partial && (
            <p data-testid="ranking-partial">{format(r.partial, { year: year!, n: partial.nMonths })}</p>
          )}
          {settled && month && (
            <table className="rank" data-testid="ranking-table">
              <caption className="sr-only">
                {format(r.caption, { period: byYear ? year! : month, series: t.dashboard.seriesNames[scale] })}
              </caption>
              <thead>
                <tr>
                  {COLUMNS.map((col) => (
                    <th key={col.key} scope="col" aria-sort={sort.key === col.key ? (sort.dir === "asc" ? "ascending" : "descending") : undefined}>
                      <button type="button" onClick={() => setSort(nextSort(sort, col.key))} data-testid={`ranking-sort-${col.key}`}>
                        {r[col.label]}
                        <span aria-hidden="true" className="rank-arrow">
                          {sort.key === col.key ? (sort.dir === "asc" ? "▲" : "▼") : ""}
                        </span>
                      </button>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {sorted.map((row) => (
                  <tr key={row.id} data-id={row.id} className={row.id === currentProvince ? "is-current" : undefined}>
                    <th scope="row">
                      <button type="button" aria-current={row.id === currentProvince || undefined} onClick={() => dispatch({ type: "setRegion", id: row.id })}>
                        {row.name}
                        {row.id === currentProvince && <span className="sr-only"> ({r.current})</span>}
                      </button>
                    </th>
                    <td className="num">
                      {num(row.data?.value, 0)}
                      {(row.data?.estimated || row.data?.provisional) && (
                        <span className="rank-flag">
                          {[row.data.estimated ? r.estimated : "", row.data.provisional ? r.provisional : ""].filter(Boolean).join(" ")}
                        </span>
                      )}
                    </td>
                    <td className="num">{num(densityOf(row), 2)}</td>
                    <td className="num">{row.data?.ratio == null ? NO_VALUE : `${num(row.data.ratio, 2)}×`}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </>
      )}
      <NotesBody state={notes}>
        {catalog && <p className="dash-note muted">{format(r.note, { what: byYear ? r.noteYear : r.noteMonth })}</p>}
        {catalog && flagged && <p className="dash-note muted">{r.flags}</p>}
        <p className="dash-note muted">{t.areas.caveat}</p>
      </NotesBody>
    </section>
  );
}
