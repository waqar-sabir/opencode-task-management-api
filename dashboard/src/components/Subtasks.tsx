import { useEffect, useState } from "react";
import {
  createSubtask,
  deleteSubtask,
  listSubtasks,
  updateSubtask,
} from "../api/client";
import { toApiError, type ApiError } from "../api/error";
import type { Subtask } from "../api/types";
import { ApiErrorNotice } from "./ApiErrorNotice";
export function Subtasks({ taskId, title }: { taskId: string; title: string }) {
  const [open, setOpen] = useState(false),
    [version, setVersion] = useState(0);
  const [state, setState] = useState<{
    items: Subtask[];
    error: ApiError | null;
    key: string | null;
  }>({ items: [], error: null, key: null });
  const [newTitle, setNewTitle] = useState(""),
    [busy, setBusy] = useState(false),
    [validation, setValidation] = useState("");
  const [editing, setEditing] = useState<string | null>(null),
    [draft, setDraft] = useState("");
  const key = `${taskId}:${version}`;
  const loading = open && state.key !== key;
  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    listSubtasks(taskId, controller.signal)
      .then((result) => {
        if (!controller.signal.aborted)
          setState({ items: result.items, error: null, key });
      })
      .catch((error: unknown) => {
        if (!controller.signal.aborted)
          setState((previous) => ({
            ...previous,
            error: toApiError(error),
            key,
          }));
      });
    return () => controller.abort();
  }, [open, taskId, key]);
  async function mutate(action: () => Promise<unknown>, after?: () => void) {
    setBusy(true);
    setValidation("");
    try {
      await action();
      after?.();
      setVersion((value) => value + 1);
    } catch (error) {
      setState((previous) => ({ ...previous, error: toApiError(error) }));
    } finally {
      setBusy(false);
    }
  }
  function valid(value: string): boolean {
    const length = Array.from(value.trim()).length;
    if (!length || length > 200) {
      setValidation("Subtask titles need 1–200 characters.");
      return false;
    }
    return true;
  }
  return (
    <details
      className="subtasks"
      open={open}
      onToggle={(event) => setOpen(event.currentTarget.open)}
    >
      <summary>
        Subtasks{" "}
        {state.key
          ? `(${state.items.filter((item) => item.completed).length}/${state.items.length})`
          : ""}
      </summary>
      <p className="workspace-note">
        Saved with this task. Parent completion is independent.
      </p>
      {loading ? <p role="status">Loading subtasks…</p> : null}
      {state.error ? (
        <ApiErrorNotice
          compact
          error={state.error}
          onRetry={() => setVersion((value) => value + 1)}
        />
      ) : null}
      <ul className="subtask-list" aria-label={`Subtasks for “${title}”`}>
        {state.items.map((item) => (
          <li key={item.id}>
            <label className={item.completed ? "subtask-done" : ""}>
              <input
                type="checkbox"
                checked={item.completed}
                disabled={busy || loading}
                onChange={() => {
                  void mutate(() =>
                    updateSubtask(taskId, item.id, {
                      completed: !item.completed,
                    }),
                  );
                }}
              />
              {item.title}
            </label>
            {editing === item.id ? (
              <form
                onSubmit={(event) => {
                  event.preventDefault();
                  if (valid(draft))
                    void mutate(
                      () =>
                        updateSubtask(taskId, item.id, { title: draft.trim() }),
                      () => setEditing(null),
                    );
                }}
              >
                <input
                  aria-label={`Rename subtask “${item.title}”`}
                  value={draft}
                  onChange={(event) => setDraft(event.target.value)}
                  disabled={busy}
                />
                <button
                  type="submit"
                  className="button button--quiet"
                  disabled={busy}
                >
                  Save name
                </button>
                <button
                  type="button"
                  className="button button--quiet"
                  onClick={() => setEditing(null)}
                  disabled={busy}
                >
                  Cancel rename
                </button>
              </form>
            ) : (
              <span className="subtask-actions">
                <button
                  type="button"
                  className="button button--quiet"
                  aria-label={`Rename subtask “${item.title}”`}
                  disabled={busy || loading}
                  onClick={() => {
                    setEditing(item.id);
                    setDraft(item.title);
                  }}
                >
                  Rename
                </button>
                <button
                  type="button"
                  className="button button--quiet"
                  aria-label={`Delete subtask “${item.title}”`}
                  disabled={busy || loading}
                  onClick={() => {
                    void mutate(() => deleteSubtask(taskId, item.id));
                  }}
                >
                  Remove
                </button>
              </span>
            )}
          </li>
        ))}
      </ul>
      <form
        className="subtask-add"
        onSubmit={(event) => {
          event.preventDefault();
          if (valid(newTitle))
            void mutate(
              () => createSubtask(taskId, newTitle.trim()),
              () => setNewTitle(""),
            );
        }}
      >
        <input
          aria-label={`New subtask for “${title}”`}
          placeholder="Add a subtask…"
          value={newTitle}
          onChange={(event) => setNewTitle(event.target.value)}
          disabled={busy || loading || state.items.length >= 50}
        />
        <button
          className="button button--quiet"
          type="submit"
          disabled={busy || loading || state.items.length >= 50}
        >
          Add subtask
        </button>
      </form>
      {state.items.length >= 50 ? <p>50-subtask limit reached.</p> : null}
      {validation ? (
        <p role="alert" className="field-error">
          {validation}
        </p>
      ) : null}
    </details>
  );
}
