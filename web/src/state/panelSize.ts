// Sizes of the panels that a handle resizes (docs/design.md, "Drag handles"). 0 is a closed panel.
import { useCallback, useEffect, useRef, useState } from "react";

export interface PanelLimits {
  storageKey: string;
  /** Smallest open size; dragging below half of it closes the panel. */
  min: number;
  max: () => number;
  initial: () => number;
  step: number;
  bigStep: number;
}

/** Left panel: 40% of the viewport at most, capped at 560 px. */
export const LEFT: PanelLimits = {
  storageKey: "fire-calendar:left-width",
  min: 240,
  max: () => Math.max(240, Math.min(560, Math.floor(window.innerWidth * 0.4))),
  initial: () => 260,
  step: 16,
  bigStep: 64,
};

/** Calendar: 30% of the viewport, tall enough for its 12 rows; the map and its tabs keep 280 px. */
export const CALENDAR: PanelLimits = {
  storageKey: "fire-calendar:calendar-height",
  min: 120,
  max: () => Math.max(120, window.innerHeight - 280),
  initial: () => Math.max(240, window.innerHeight * 0.3),
  step: 24,
  bigStep: 96,
};

/** 0 (closed) or a size within the limits. */
export const fitSize = (size: number, { min, max }: PanelLimits): number =>
  size < min / 2 ? 0 : Math.round(Math.min(max(), Math.max(min, size)));

/** Size after moving by `delta` with the keyboard: it closes only from the minimum, and opens at the minimum. */
export function stepSize(size: number, delta: number, limits: PanelLimits): number {
  if (delta > 0) return fitSize(Math.max(limits.min, size + (size ? delta : 0)), limits);
  return size <= limits.min ? 0 : fitSize(Math.max(limits.min, size + delta), limits);
}

function readStored(key: string): number | null {
  try {
    const raw = window.localStorage.getItem(key);
    const n = raw === null || raw === "" ? NaN : Number(raw);
    return Number.isFinite(n) ? n : null;
  } catch {
    return null;
  }
}

export interface PanelSize {
  size: number;
  limits: PanelLimits;
  setSize: (size: number) => void;
  /** Closes the panel, or opens it at its last open size. */
  toggle: () => void;
}

/** Size of one panel: fitted, remembered under its own key and fitted again when the window changes. */
export function usePanelSize(limits: PanelLimits): PanelSize {
  const [size, setState] = useState(() => fitSize(readStored(limits.storageKey) ?? limits.initial(), limits));
  const openKey = `${limits.storageKey}:open`;
  const lastOpen = useRef(readStored(openKey) || size || limits.initial());
  const setSize = useCallback(
    (value: number) => {
      const next = fitSize(value, limits);
      setState(next);
      if (next) lastOpen.current = next;
      try {
        if (next) window.localStorage.setItem(openKey, String(next));
        window.localStorage.setItem(limits.storageKey, String(next));
      } catch {
        // Storage can be unavailable (private mode); the size still applies in memory.
      }
    },
    [limits, openKey],
  );
  useEffect(() => {
    const onResize = () => setState((s) => fitSize(s, limits));
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, [limits]);
  return { size, limits, setSize, toggle: () => setSize(size ? 0 : lastOpen.current) };
}
