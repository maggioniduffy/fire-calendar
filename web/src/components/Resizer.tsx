import { useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { stepSize, type PanelSize } from "../state/panelSize";

interface Props {
  panel: PanelSize;
  /** "left" resizes the panel on its left; "bottom" the one under it. */
  side: "left" | "bottom";
  label: string;
}

/** Handle between two regions: drag (to the edge closes the panel), arrows, Home / End, Enter or double click to close and open. */
export function Resizer({ panel, side, label }: Props) {
  const { size, limits, setSize, toggle } = panel;
  const drag = useRef<{ start: number; size: number } | null>(null);
  const [dragging, setDragging] = useState(false);
  const left = side === "left";
  const name = left ? "panel" : "strip";
  /** Pointer position along the axis, growing with the panel. */
  const at = (e: PointerEvent) => (left ? e.clientX : -e.clientY);

  const end = (e: PointerEvent<HTMLDivElement>) => {
    if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
    drag.current = null;
    setDragging(false);
  };
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const next: Record<string, number | undefined> = {
      [left ? "ArrowRight" : "ArrowUp"]: stepSize(size, limits.step, limits),
      [left ? "ArrowLeft" : "ArrowDown"]: stepSize(size, -limits.step, limits),
      PageUp: stepSize(size, limits.bigStep, limits),
      PageDown: stepSize(size, -limits.bigStep, limits),
      Home: 0,
      End: limits.max(),
    };
    if (e.key !== "Enter" && next[e.key] === undefined) return;
    e.preventDefault();
    if (e.key === "Enter") toggle();
    else setSize(next[e.key]!);
  };

  return (
    <div
      className={`${name}-resizer${dragging ? " dragging" : ""}`}
      role="separator"
      aria-orientation={left ? "vertical" : "horizontal"}
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={limits.max()}
      aria-valuenow={size}
      tabIndex={0}
      data-testid={`${name}-resizer`}
      onPointerDown={(e) => {
        e.currentTarget.setPointerCapture(e.pointerId);
        drag.current = { start: at(e), size };
        setDragging(true);
      }}
      onPointerMove={(e) => drag.current && setSize(drag.current.size + at(e) - drag.current.start)}
      onPointerUp={end}
      onPointerCancel={end}
      onDoubleClick={toggle}
      onKeyDown={onKeyDown}
    >
      <span className={`${name}-grip`} aria-hidden="true" />
    </div>
  );
}
