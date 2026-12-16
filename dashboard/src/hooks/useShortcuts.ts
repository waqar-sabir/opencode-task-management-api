import { useEffect } from "react";
export function useShortcuts(actions: {
  create: () => void;
  help: () => void;
  complete: (id: string) => void;
  remove: (id: string) => void;
}) {
  useEffect(() => {
    function handle(event: KeyboardEvent) {
      const target = event.target instanceof Element ? event.target : null;
      if (
        event.defaultPrevented ||
        event.repeat ||
        event.altKey ||
        event.ctrlKey ||
        event.metaKey ||
        target?.closest(
          "input,textarea,select,[contenteditable]:not([contenteditable=false])",
        ) ||
        document.querySelector('[role="dialog"], .sortable-task.is-dragging')
      )
        return;
      const id = target?.closest(".subtasks")
        ? undefined
        : target?.closest<HTMLElement>("[data-task-id]")?.dataset.taskId;
      const key = event.key.toLowerCase();
      if (key === "n") {
        event.preventDefault();
        actions.create();
      } else if (key === "/") {
        event.preventDefault();
        document.getElementById("task-search")?.focus();
      } else if (key === "f") {
        event.preventDefault();
        document
          .querySelector<HTMLElement>('[aria-label="Filter by status"] button')
          ?.focus();
      } else if (key === "?") {
        event.preventDefault();
        actions.help();
      } else if (key === "c" && id) {
        event.preventDefault();
        actions.complete(id);
      } else if (key === "delete" && id) {
        event.preventDefault();
        actions.remove(id);
      }
    }
    document.addEventListener("keydown", handle);
    return () => document.removeEventListener("keydown", handle);
  }, [actions]);
}
