import { useId, useState, type KeyboardEvent } from "react";
import { format } from "../../i18n";
import { useT } from "../../state/prefs";
import { searchAreas, type AreaOption } from "../../state/compare";

/** Search box over provinces and departments (accents ignored): arrows move, Enter adds, Escape closes. */
export function AreaPicker({ options, disabled, onAdd }: { options: AreaOption[]; disabled: boolean; onAdd: (id: string) => void }) {
  const t = useT();
  const c = t.areas.compare;
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const inputId = useId();
  const listId = useId();
  const matches = searchAreas(options, query);
  const shown = open && !disabled && query.trim() !== "";
  const current = Math.min(active, matches.length - 1);

  const add = (id: string) => {
    setQuery("");
    setOpen(false);
    onAdd(id);
  };
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      setOpen(true);
      if (matches.length) setActive((current + (e.key === "ArrowDown" ? 1 : matches.length - 1)) % matches.length);
    } else if (e.key === "Enter" && shown && matches[current]) {
      e.preventDefault();
      add(matches[current].id);
    } else if (e.key === "Escape") {
      e.preventDefault();
      setOpen(false);
      if (!open) setQuery("");
    }
  };

  return (
    <div className="field cmp-picker">
      <label htmlFor={inputId}>{c.add}</label>
      <input
        id={inputId}
        type="text"
        role="combobox"
        aria-autocomplete="list"
        aria-expanded={shown && matches.length > 0}
        aria-controls={listId}
        aria-activedescendant={shown && matches[current] ? `${listId}-${current}` : undefined}
        autoComplete="off"
        placeholder={c.placeholder}
        value={query}
        disabled={disabled}
        data-testid="compare-search"
        onChange={(e) => {
          setQuery(e.target.value);
          setOpen(true);
          setActive(0);
        }}
        onKeyDown={onKeyDown}
        onBlur={() => setOpen(false)}
      />
      <ul id={listId} role="listbox" aria-label={c.add} className="cmp-options" hidden={!shown || !matches.length}>
        {shown &&
          matches.map((m, i) => (
            <li
              key={m.id}
              id={`${listId}-${i}`}
              role="option"
              aria-selected={i === current}
              // Keeps focus on the input, so the blur does not close the list before the click.
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => add(m.id)}
            >
              {m.label}
            </li>
          ))}
      </ul>
      <p className="dash-note muted" role="status">
        {disabled ? c.full : shown ? (matches.length ? format(c.matches, { n: matches.length }) : c.none) : ""}
      </p>
    </div>
  );
}
