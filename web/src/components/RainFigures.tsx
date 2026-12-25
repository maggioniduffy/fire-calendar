// Rainfall of the area in the inspector (SA8.5): the chosen month and its source. Association only, never a cause.
import type { RainPayload, YM } from "../api/types";
import { format, formatNumber } from "../i18n";
import { monthKey } from "../charts/dashboard-scales";
import { NO_VALUE } from "../state/inspectorModel";
import { usePrefs, useT } from "../state/prefs";
import { formatSpi, rainAt, spiClass, SPI_RARE } from "../state/rain";
import type { RainState } from "../state/RainContext";

export function RainFigures({ rain, month }: { rain: RainState; month: YM | null }) {
  const t = useT();
  const { lang } = usePrefs();
  const r = t.rain;

  if (rain.status === "unavailable" || !month) return null;
  if (rain.status !== "ready") {
    return (
      <p className={rain.status === "error" ? "field-error rain-block" : "muted rain-block"} data-testid="rain-status">
        {rain.status === "error" ? r.error : r.loading}
      </p>
    );
  }

  const m = rainAt(rain.rain, month.year, month.month);
  const spi = m.spi3;
  // Why there is no figure, or what limits the one shown.
  const notes: string[] = [];
  if (m.afterEnd) notes.push(format(r.notYet, { end: rain.rain.period.end }));
  else if (m.mm === null) notes.push(r.noData);
  else if (spi === null) notes.push(m.noSpi ? r.noSpi : r.spiMissing);
  else {
    if (m.arid) notes.push(r.arid);
    if (Math.abs(spi) >= SPI_RARE) notes.push(r.rare);
  }

  return (
    <div className="rain-block" data-testid="rain-figures" data-month={monthKey(month.year, month.month)}>
      <dl className="rows figures">
        <div className="row">
          <dt>{r.month}</dt>
          <dd className="num" data-testid="fig-rain">
            {m.mm === null ? NO_VALUE : format(r.mm, { mm: formatNumber(m.mm, lang) })}
          </dd>
        </div>
        <div className="row">
          <dt>{r.spi}</dt>
          <dd className="num" data-testid="fig-spi">
            {spi === null ? NO_VALUE : formatSpi(spi, lang)}
          </dd>
        </div>
      </dl>
      {spi !== null && <p data-testid="fig-spi-class">{r.classes[spiClass(spi)]}</p>}
      {notes.map((note) => (
        <p key={note} className="muted" data-testid="rain-note">
          {note}
        </p>
      ))}
    </div>
  );
}

/** Source, reference period and license, inside the "Source and method" disclosure. */
export function RainSource({ rain }: { rain: RainPayload }) {
  const t = useT();
  const { lang } = usePrefs();
  const { meta, period } = rain;
  return (
    <div className="rain-source" data-testid="rain-source">
      <dl className="rows figures">
        <div className="row">
          <dt>{t.rain.source}</dt>
          <dd>
            <a href={meta.url} target="_blank" rel="noreferrer" lang="en">
              {meta.source}
            </a>
          </dd>
        </div>
        <div className="row">
          <dt>{t.rain.period}</dt>
          <dd className="num">
            {period.start} – {period.end}
          </dd>
        </div>
        <div className="row">
          <dt>{t.rain.reference}</dt>
          <dd className="num">{meta.reference}</dd>
        </div>
        <div className="row">
          <dt>{t.rain.license}</dt>
          <dd>{meta.license}</dd>
        </div>
        <div className="row">
          <dt>{t.rain.doi}</dt>
          <dd className="num">{meta.doi}</dd>
        </div>
      </dl>
      <p className="muted">{lang === "en" ? meta.note_en : meta.note_es}</p>
    </div>
  );
}
