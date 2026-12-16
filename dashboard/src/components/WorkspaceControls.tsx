import type { Preferences, Theme } from "../lib/preferences";
export function WorkspaceControls({
  preferences,
  onTheme,
  onReset,
  onHelp,
  view,
  onView,
}: {
  preferences: Preferences;
  onTheme: (theme: Theme) => void;
  onReset: () => void;
  onHelp: () => void;
  view: "tasks" | "analytics";
  onView: (view: "tasks" | "analytics") => void;
}) {
  return (
    <div className="workspace-controls">
      <nav aria-label="Dashboard views" className="segmented">
        <button
          className="segmented-button"
          aria-pressed={view === "tasks"}
          onClick={() => onView("tasks")}
          type="button"
        >
          Tasks
        </button>
        <button
          className="segmented-button"
          aria-pressed={view === "analytics"}
          onClick={() => onView("analytics")}
          type="button"
        >
          Analytics
        </button>
      </nav>
      <div className="workspace-settings">
        <label>
          Appearance{" "}
          <select
            aria-label="Appearance"
            value={preferences.theme}
            onChange={(event) => onTheme(event.target.value as Theme)}
          >
            <option value="system">System</option>
            <option value="light">Light</option>
            <option value="dark">Dark</option>
          </select>
        </label>
        <button className="button button--quiet" type="button" onClick={onHelp}>
          Keyboard shortcuts
        </button>
        <button
          className="button button--quiet"
          type="button"
          onClick={onReset}
        >
          Reset display preferences
        </button>
      </div>
    </div>
  );
}
