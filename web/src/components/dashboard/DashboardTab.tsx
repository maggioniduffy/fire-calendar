import { useLayoutEffect, useRef } from "react";
import { useSelection } from "../../state/SelectionContext";
import { CompareCard } from "./CompareCard";
import { Dashboard } from "./Dashboard";
import { RankingCard } from "./RankingCard";
import "./areas.css";

/**
 * The Dashboard of the chosen area followed by the cards that look at several areas (SA8.6). Those stay mounted while
 * another area loads, and the space of the charts above them is held, so choosing a province in the ranking does not
 * move the page.
 */
export function DashboardTab() {
  const { data } = useSelection();
  const ready = data.status === "ready";
  const box = useRef<HTMLDivElement>(null);
  const height = useRef(0);
  useLayoutEffect(() => {
    if (ready) height.current = box.current?.offsetHeight ?? 0;
    else if (box.current) box.current.style.minHeight = `${height.current}px`;
    if (ready && box.current) box.current.style.minHeight = "";
  });
  return (
    <>
      <div ref={box} className="areas-hold">
        <Dashboard />
      </div>
      <div className="areas">
        <CompareCard />
        <RankingCard />
      </div>
    </>
  );
}
