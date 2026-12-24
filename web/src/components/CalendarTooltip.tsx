import { useLayoutEffect, useRef, type ReactNode } from "react";

const MARGIN = 8;
const OFFSET = 6;

/**
 * Tooltip of a calendar cell, fixed to the viewport so no scroll container clips it: above the cell when it fits,
 * else below, and always kept inside the window. It follows the cell while anything scrolls or resizes.
 */
export function CalendarTooltip({ anchor, children }: { anchor: HTMLElement; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const place = () => {
      const el = ref.current;
      if (!el) return;
      // Measured at the left edge, where the shrink-to-fit width is not squeezed by the right one.
      el.style.left = "0px";
      el.style.top = "0px";
      const { offsetWidth: w, offsetHeight: h } = el;
      const cell = anchor.getBoundingClientRect();
      const vw = document.documentElement.clientWidth;
      const vh = document.documentElement.clientHeight;
      const clamp = (v: number, max: number) => Math.max(MARGIN, Math.min(v, max));
      const above = cell.top - h - OFFSET;
      el.style.left = `${clamp(cell.left + cell.width / 2 - w / 2, vw - w - MARGIN)}px`;
      el.style.top = `${clamp(above >= MARGIN ? above : cell.bottom + OFFSET, vh - h - MARGIN)}px`;
    };
    place();
    window.addEventListener("scroll", place, true);
    window.addEventListener("resize", place);
    return () => {
      window.removeEventListener("scroll", place, true);
      window.removeEventListener("resize", place);
    };
  });

  return (
    <div ref={ref} className="cal-tip" id="cal-tip" role="tooltip" data-testid="calendar-tooltip">
      {children}
    </div>
  );
}
