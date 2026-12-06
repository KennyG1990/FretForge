import type { ReactNode } from "react";
import type { MicPermissionState, ScreenId } from "../types/contracts";

interface AppShellProps {
  activeScreen: ScreenId;
  onNavigate: (s: ScreenId) => void;
  practiceMode: boolean;
  micStatus: {
    permission: MicPermissionState;
    running: boolean;
    clipping: boolean;
  };
  onToggleMic: () => void;
  children: ReactNode;
}

const NAV_ITEMS: { id: ScreenId; label: string }[] = [
  { id: "learn", label: "Learn" },
  { id: "songs", label: "Songs" },
  { id: "import", label: "Import" },
  { id: "chords", label: "Chords" },
  { id: "tools", label: "Tools" },
  { id: "settings", label: "Settings" },
];

export function AppShell({
  activeScreen,
  onNavigate,
  practiceMode,
  micStatus,
  onToggleMic,
  children,
}: AppShellProps) {
  const pillClass = micStatus.clipping
    ? "ff-mic-pill is-clipping"
    : micStatus.running
    ? "ff-mic-pill is-live"
    : micStatus.permission === "denied"
    ? "ff-mic-pill is-denied"
    : "ff-mic-pill";

  const pillText = micStatus.clipping
    ? "Mic Clipping!"
    : micStatus.running
    ? "Mic Live (WASM)"
    : micStatus.permission === "denied"
    ? "Preview Only (Mic Denied)"
    : "Mic Off";

  return (
    <div className={`ff-shell ${practiceMode ? "ff-practice-mode" : ""}`}>
      <header className="ff-header">
        <div className="ff-brand">
          <span className="ff-tag">FRETFORGE · OFFLINE-FIRST GUITAR COACH</span>
          <h1 className="ff-title">FretForge</h1>
        </div>
        <div className="ff-header-right">
          <span className={pillClass} data-testid="mic-status-pill" aria-live="polite">
            {pillText}
          </span>
          <button type="button" onClick={onToggleMic} data-testid="header-mic-toggle">
            {micStatus.running ? "Stop Mic" : "Start Mic"}
          </button>
        </div>
      </header>

      {!practiceMode && (
        <nav className="ff-nav ff-nav-bottom" aria-label="Main navigation">
          {NAV_ITEMS.map((item) => (
            <button
              key={item.id}
              type="button"
              className={activeScreen === item.id ? "active" : ""}
              aria-current={activeScreen === item.id ? "page" : undefined}
              onClick={() => onNavigate(item.id)}
              data-testid={`nav-${item.id}`}
            >
              {item.label}
            </button>
          ))}
        </nav>
      )}

      <main>{children}</main>
    </div>
  );
}
