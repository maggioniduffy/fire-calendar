import { lazy, Suspense, useEffect, useState, type CSSProperties } from "react";
import { HoverHeader } from "./components/HoverHeader";
import { SettingsButton } from "./components/Settings";
import { MonthStepper } from "./components/MonthStepper";
import { LeftPanel } from "./components/LeftPanel";
import { Inspector } from "./components/Inspector";
import { CalendarStrip } from "./components/CalendarStrip";
import { Resizer } from "./components/Resizer";
import { CompareTab } from "./components/dashboard/CompareTab";
import { Dashboard } from "./components/dashboard/Dashboard";
import { CALENDAR, LEFT, usePanelSize } from "./state/panelSize";
import { useT } from "./state/prefs";
import { RainProvider } from "./state/RainContext";

const MapView = lazy(() => import("./components/MapView"));

type Tab = "map" | "dashboard" | "compare";
const tabs: readonly Tab[] = ["map", "dashboard", "compare"];

export function App() {
  const t = useT();
  const [tab, setTab] = useState<Tab>(() => (new URLSearchParams(window.location.search).has("compare") ? "compare" : "map"));
  const calendar = usePanelSize(CALENDAR);
  const left = usePanelSize(LEFT);

  useEffect(() => {
    document.title = `${t.app.title} · ${t.app.event}`;
  }, [t]);

  return (
    <RainProvider>
      <div
        className="shell"
        data-left={left.size ? "open" : "closed"}
        data-calendar={!calendar.size ? "closed" : calendar.size <= CALENDAR.min ? "compact" : "open"}
        style={{ "--cal-h": `${calendar.size}px`, "--left-w": `${left.size}px` } as CSSProperties}
      >
        <HoverHeader />
        <LeftPanel />
        <Resizer panel={left} side="left" label={t.panel.resize} />
        <main className="center card" data-testid="center" data-tab={tab}>
          <div className="center-head">
            <div className="tabs" role="tablist" aria-label={t.tabs.label}>
              {tabs.map((id) => (
                <button
                  key={id}
                  type="button"
                  role="tab"
                  id={`tab-${id}`}
                  aria-selected={tab === id}
                  aria-controls={`panel-${id}`}
                  tabIndex={tab === id ? 0 : -1}
                  onClick={() => setTab(id)}
                  onKeyDown={(e) => {
                    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
                    const next = tabs[(tabs.indexOf(id) + (e.key === "ArrowRight" ? 1 : tabs.length - 1)) % tabs.length];
                    setTab(next);
                    document.getElementById(`tab-${next}`)?.focus();
                  }}
                >
                  {t.tabs[id]}
                </button>
              ))}
            </div>
            <MonthStepper />
            <SettingsButton />
          </div>
          <div className="tab-panel" role="tabpanel" id="panel-map" aria-labelledby="tab-map" hidden={tab !== "map"}>
            <Suspense fallback={<div className="map" />}>
              <MapView />
            </Suspense>
          </div>
          <div
            className="tab-panel dashboard"
            role="tabpanel"
            id="panel-dashboard"
            aria-labelledby="tab-dashboard"
            hidden={tab !== "dashboard"}
          >
            <Dashboard />
          </div>
          <div className="tab-panel dashboard" role="tabpanel" id="panel-compare" aria-labelledby="tab-compare" hidden={tab !== "compare"}>
            <CompareTab />
          </div>
        </main>
        <Inspector />
        <Resizer panel={calendar} side="bottom" label={t.calendar.resize} />
        <CalendarStrip />
      </div>
    </RainProvider>
  );
}
