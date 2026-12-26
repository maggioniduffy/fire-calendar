import { useEffect, useMemo, useState } from "react";
import { getCatalog } from "../../api/staticData";
import { format } from "../../i18n";
import { useAreaCalendars, useNear } from "../../state/areaCalendars";
import { areaOptions, compareSearch, MAX_EXTRA, parseCompare, type CompareParams, type Unit } from "../../state/compare";
import { useNotes } from "../../state/notes";
import { useT } from "../../state/prefs";
import { apiScale } from "../../state/selection";
import { useSelection } from "../../state/SelectionContext";
import { AreaPicker } from "./AreaPicker";
import { NotesBody, NotesButton } from "../Notes";
import { CompareMaps } from "./CompareMaps";
import { CompareMonthly, CompareYearly, Marker, type ComparedArea } from "./CompareCharts";

const UNITS: readonly Unit[] = ["count", "km2"];

/** Current area plus up to two more (SA8.6). The added areas and the unit live in the URL. */
export function CompareCard() {
  const t = useT();
  const c = t.areas.compare;
  const { state, dispatch } = useSelection();
  const catalog = getCatalog();
  const areas = useMemo(() => catalog?.areas ?? [], [catalog]);
  const options = useMemo(() => areaOptions(areas), [areas]);
  const current = state.area.kind === "region" ? state.area.id : null;
  const [params, setParams] = useState(() => parseCompare(window.location.search, areas));
  const [ref, near] = useNear();
  const notes = useNotes();

  const extra = params.ids.filter((id) => id !== current).slice(0, MAX_EXTRA);
  const ids = current ? [current, ...extra] : [];
  const scale = apiScale(state.scale);
  const calendars = useAreaCalendars(ids, scale, near && extra.length > 0);

  // Back and forward restore the comparison, and the area it was made with.
  useEffect(() => {
    const onPop = () => {
      const next = parseCompare(window.location.search, areas);
      setParams(next);
      if (next.area) dispatch({ type: "setRegion", id: next.area });
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, [areas, dispatch]);

  // A change of the page's area is kept in the link of the same history entry.
  useEffect(() => {
    const now = parseCompare(window.location.search, areas);
    if (!current || !now.ids.length || new URLSearchParams(window.location.search).get("area") === current) return;
    window.history.replaceState(window.history.state, "", url({ ...now, ids: now.ids.filter((id) => id !== current), area: current }));
  }, [current, areas]);

  const write = (next: CompareParams) => {
    setParams(next);
    window.history.pushState(null, "", url(next));
  };
  const option = (id: string) => options.find((o) => o.id === id)!;
  const loaded: ComparedArea[] = ids.flatMap((id) => {
    const cal = calendars.data.get(id);
    return cal ? [{ id, label: option(id).label, areaKm2: areas.find((a) => a.id === id)!.area_km2, cal }] : [];
  });

  return (
    <>
      <section className="dash-chart areas-card" ref={ref} aria-labelledby="compare-title" data-testid="compare">
        <header className="dash-chart-head">
          <h2 id="compare-title" className="dash-chart-title">
            {c.title}
          </h2>
          <NotesButton state={notes} of={c.title} testId="compare-notes" />
        </header>
        {!catalog ? (
          <p data-testid="compare-unavailable">{t.areas.unavailable}</p>
        ) : !current ? (
          <p data-testid="compare-unavailable">{t.areas.onlyRegions}</p>
        ) : (
          <>
            <div className="cmp-controls">
              <AreaPicker
                options={options.filter((o) => !ids.includes(o.id))}
                disabled={extra.length >= MAX_EXTRA}
                onAdd={(id) => write({ ...params, ids: [...extra, id], area: current })}
              />
              <div className="field">
                <span className="muted" id="compare-unit">
                  {c.unit}
                </span>
                <div className="segmented cmp-segmented" role="group" aria-labelledby="compare-unit">
                  {UNITS.map((u) => (
                    <button key={u} type="button" aria-pressed={params.unit === u} onClick={() => params.unit !== u && write({ ids: extra, unit: u, area: current })} data-testid={`compare-unit-${u}`}>
                      {c[u]}
                    </button>
                  ))}
                </div>
              </div>
            </div>
            <ul className="cmp-chips" aria-label={c.list}>
              {ids.map((id, i) => (
                <li key={id} data-testid={`compare-area-${id}`}>
                  <svg width="12" height="12" aria-hidden="true">
                    <Marker i={i} x={6} y={6} />
                  </svg>
                  <span>{option(id).label}</span>
                  {i === 0 ? (
                    <span className="muted">({c.current})</span>
                  ) : (
                    <button
                      type="button"
                      className="cmp-remove"
                      aria-label={format(c.remove, { name: option(id).label })}
                      onClick={() => write({ ...params, ids: extra.filter((x) => x !== id), area: current })}
                    >
                      ×
                    </button>
                  )}
                </li>
              ))}
            </ul>
            {!extra.length && <p className="muted">{c.empty}</p>}
            {extra.length > 0 && calendars.pending > 0 && (
              <p className="muted" role="status">
                {format(t.areas.loading, { done: ids.length - calendars.pending, total: ids.length })}
              </p>
            )}
            {calendars.failed.length > 0 && (
              <p role="alert">
                {format(t.areas.failed, { names: calendars.failed.map((id) => option(id).label).join(", ") })}{" "}
                <button type="button" className="btn" onClick={calendars.retry}>
                  {t.areas.retry}
                </button>
              </p>
            )}
          </>
        )}
        <NotesBody state={notes}>
          <p className="dash-note muted">{t.areas.caveat}</p>
          <p className="dash-note muted" data-testid="compare-trend">
            {c.trend}
          </p>
        </NotesBody>
      </section>
      {extra.length > 0 && loaded.length > 0 && calendars.pending === 0 && (
        <div className="dash-grid areas-grid">
          <CompareMaps areas={loaded} scale={scale} unit={params.unit} active={near} />
          <CompareMonthly areas={loaded} scale={scale} unit={params.unit} />
          <CompareYearly areas={loaded} scale={scale} unit={params.unit} />
        </div>
      )}
    </>
  );
}

const url = (params: CompareParams) => `${window.location.pathname}${compareSearch(window.location.search, params)}${window.location.hash}`;
