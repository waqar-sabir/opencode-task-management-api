import { useState } from "react";
import type { Preferences, Preset, Theme } from "../lib/preferences";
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
export function Presets({
  presets,
  fields,
  onSave,
  onApply,
  onRemove,
}: {
  presets: Preset[];
  fields: Omit<Preset, "id" | "name">;
  onSave: (preset: Preset) => void;
  onApply: (preset: Preset) => void;
  onRemove: (id: string) => void;
}) {
  const [name, setName] = useState(""),
    [selected, setSelected] = useState(""),
    [error, setError] = useState("");
  return (
    <div className="preset-bar">
      <label className="select-field">
        Saved view{" "}
        <select
          aria-label="Saved presets"
          value={presets.some((item) => item.id === selected) ? selected : ""}
          onChange={(event) => {
            setSelected(event.target.value);
            const item = presets.find(
              (value) => value.id === event.target.value,
            );
            if (item) onApply(item);
          }}
        >
          <option value="">Choose a preset</option>
          {presets.map((item) => (
            <option key={item.id} value={item.id}>
              {item.name}
            </option>
          ))}
        </select>
      </label>
      <button
        type="button"
        className="button button--quiet"
        disabled={!presets.some((item) => item.id === selected)}
        onClick={() => {
          onRemove(selected);
          setSelected("");
        }}
      >
        Remove preset
      </button>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          const trimmed = name.trim();
          if (!trimmed || Array.from(trimmed).length > 40) {
            setError("Use a preset name of 1–40 characters.");
            return;
          }
          if (
            presets.some(
              (item) => item.name.toLowerCase() === trimmed.toLowerCase(),
            )
          ) {
            setError("That preset name already exists.");
            return;
          }
          if (presets.length >= 20) {
            setError("Remove a preset before adding another (maximum 20).");
            return;
          }
          const id = crypto.randomUUID();
          onSave({ id, name: trimmed, ...fields });
          setName("");
          setError("");
          setSelected(id);
        }}
      >
        <input
          aria-label="Preset name"
          placeholder="Name this view…"
          value={name}
          onChange={(event) => setName(event.target.value)}
        />
        <button className="button button--quiet" type="submit">
          Save preset
        </button>
      </form>
      <p className="workspace-note">
        Saves status, priority, sort, and page size in this browser. Search text
        is not saved.
      </p>
      {error ? (
        <p role="alert" className="field-error">
          {error}
        </p>
      ) : null}
    </div>
  );
}
