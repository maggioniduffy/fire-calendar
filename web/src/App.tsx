import { lazy, Suspense, useEffect, useState, type CSSProperties } from "react";
import { HoverHeader } from "./components/HoverHeader";
import { SettingsButton } from "./components/Settings";
import { MonthStepper } from "./components/MonthStepper";
import { LeftPanel } from "./components/LeftPanel";
import { Inspector } from "./components/Inspector";
import { CalendarStrip } from "./components/CalendarStrip";
import { PanelResizer, usePanelWidth } from "./components/PanelResizer";
import { StripResizer, useStripHeight } from "./components/StripResizer";
import { DashboardTab } from "./components/dashboard/DashboardTab";
import { useT } from "./state/prefs";
import { RainProvider } from "./state/RainContext";

const MapView = lazy(() => import("./components/MapView"));

type Tab = "map" | "dashboard";
const tabs: readonly Tab[] = ["map", "dashboard"];

export function App() {
  const t = useT();
  const [tab, setTab] = useState<Tab>(() => (new URLSearchParams(window.location.search).has("compare") ? "dashboard" : "map"));
  const { height, setHeight } = useStripHeight();
  const { width, setWidth } = usePanelWidth();

  useEffect(() => {
    document.title = `${t.app.title} · ${t.app.event}`;
  }, [t]);

  return (
    <RainProvider>
      <div className="shell" style={{ "--cal-h": `${height}px`, "--left-w": `${width}px` } as CSSProperties}>
        <HoverHeader />
        <LeftPanel />
        <PanelResizer width={width} onChange={setWidth} />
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
                    const next = tabs[(tabs.indexOf(id) + 1) % tabs.length];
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
            <DashboardTab />
          </div>
        </main>
        <Inspector />
        <StripResizer height={height} onChange={setHeight} />
        <CalendarStrip />
      </div>
    </RainProvider>
  );
}
