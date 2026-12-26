import { CompareCard } from "./CompareCard";
import { RankingCard } from "./RankingCard";
import "./dashboard.css";
import "./areas.css";

/** Compare tab: up to three areas side by side (maps, months, years) and the ranking of the provinces (SA8.6). */
export function CompareTab() {
  return (
    <div className="areas">
      <CompareCard />
      <RankingCard />
    </div>
  );
}
