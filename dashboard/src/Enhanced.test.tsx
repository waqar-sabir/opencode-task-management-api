import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { App } from "./App";
import type { Subtask, Task } from "./api/types";
import {
  COMPLETED_TASK,
  TODO_TASK,
  jsonResponse,
  errorResponse,
} from "./test/fixtures";
import { PREFERENCES_KEY } from "./lib/preferences";
function api() {
  const tasks: Task[] = [
    { ...TODO_TASK, priority: "high" },
    { ...COMPLETED_TASK },
  ];
  const children: Subtask[] = [];
  let failAnalytics = false;
  const fetchMock = vi.fn(
    async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(input), "http://localhost"),
        method = init?.method ?? "GET";
      if (url.pathname === "/healthz") return jsonResponse({ status: "ok" });
      if (url.pathname === "/api/v1/tasks" && method === "GET") {
        if (url.searchParams.get("pagination") === "cursor") {
          if (failAnalytics)
            return errorResponse(
              503,
              "STORAGE_UNAVAILABLE",
              "Analytics unavailable",
            );
          return jsonResponse({
            items: tasks,
            limit: 100,
            nextCursor: null,
            hasMore: false,
          });
        }
        const filtered = tasks.filter(
          (task) =>
            (!url.searchParams.get("status") ||
              task.status === url.searchParams.get("status")) &&
            (!url.searchParams.get("priority") ||
              task.priority === url.searchParams.get("priority")) &&
            (!url.searchParams.get("q") ||
              task.title
                .toLowerCase()
                .includes(url.searchParams.get("q")!.toLowerCase())),
        );
        const limit = Number(url.searchParams.get("limit") ?? 20);
        return jsonResponse({
          items: filtered.slice(0, limit),
          total: filtered.length,
          limit,
          page: 1,
        });
      }
      const childPath = url.pathname.match(
        /^\/api\/v1\/tasks\/([^/]+)\/subtasks(?:\/([^/]+))?$/,
      );
      if (childPath) {
        const parent = childPath[1]!,
          id = childPath[2];
        if (method === "GET")
          return jsonResponse({
            items: children.filter((child) => child.taskId === parent),
          });
        if (method === "POST") {
          const body = JSON.parse(String(init?.body));
          const child: Subtask = {
            id: `child-${children.length}`,
            taskId: parent,
            title: body.title,
            completed: false,
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
          };
          children.push(child);
          return jsonResponse(child, 201);
        }
        const index = children.findIndex((child) => child.id === id);
        const current = children[index];
        if (!current) return errorResponse(404, "NOT_FOUND", "Missing");
        if (method === "PATCH") {
          const updated = { ...current, ...JSON.parse(String(init?.body)) };
          children[index] = updated;
          return jsonResponse(updated);
        }
        if (method === "DELETE") {
          children.splice(index, 1);
          return new Response(null, { status: 204 });
        }
      }
      const complete = url.pathname.match(
        /^\/api\/v1\/tasks\/([^/]+)\/complete$/,
      );
      if (complete && method === "POST") {
        const index = tasks.findIndex((task) => task.id === complete[1]);
        tasks[index] = {
          ...tasks[index]!,
          status: "completed",
          completedAt: new Date().toISOString(),
        };
        return jsonResponse(tasks[index]);
      }
      const id = url.pathname.split("/").at(-1);
      const index = tasks.findIndex((task) => task.id === id);
      if (method === "DELETE" && index >= 0) {
        tasks.splice(index, 1);
        return new Response(null, { status: 204 });
      }
      if (method === "PATCH" && index >= 0) {
        tasks[index] = { ...tasks[index]!, ...JSON.parse(String(init?.body)) };
        return jsonResponse(tasks[index]);
      }
      if (method === "POST") {
        const created = {
          ...TODO_TASK,
          ...JSON.parse(String(init?.body)),
          id: "created",
        };
        tasks.push(created);
        return jsonResponse(created, 201);
      }
      return errorResponse(404, "NOT_FOUND", "Unknown route");
    },
  );
  vi.stubGlobal("fetch", fetchMock);
  return {
    fetchMock,
    tasks,
    children,
    failAnalytics: (value: boolean) => {
      failAnalytics = value;
    },
  };
}
afterEach(() => vi.unstubAllGlobals());
async function ready() {
  await screen.findByText(TODO_TASK.title);
}
function card(title = TODO_TASK.title) {
  return screen.getByRole("listitem", { name: `Task “${title}”` });
}

describe("Phase 9 workspace", () => {
  it("persists manual theme selection, restores it and resets preferences", async () => {
    api();
    const user = userEvent.setup();
    const first = render(<App />);
    await ready();
    await user.selectOptions(
      screen.getByRole("combobox", { name: "Appearance" }),
      "dark",
    );
    expect(document.documentElement.dataset.theme).toBe("dark");
    first.unmount();
    render(<App />);
    await ready();
    expect(screen.getByRole("combobox", { name: "Appearance" })).toHaveValue(
      "dark",
    );
    await user.click(
      screen.getByRole("button", { name: "Reset display preferences" }),
    );
    expect(document.documentElement.dataset.theme).toBe("system");
    expect(JSON.parse(localStorage.getItem(PREFERENCES_KEY)!)).toMatchObject({
      theme: "system",
      order: [],
      presets: [],
    });
  });
  it("saves and applies non-text presets without retaining search text", async () => {
    api();
    const user = userEvent.setup();
    render(<App />);
    await ready();
    await user.selectOptions(
      screen.getByLabelText("Filter by priority"),
      "high",
    );
    await user.type(screen.getByRole("searchbox"), "private search");
    await user.type(screen.getByLabelText("Preset name"), "Focused");
    await user.click(screen.getByRole("button", { name: "Save preset" }));
    const stored = localStorage.getItem(PREFERENCES_KEY)!;
    expect(stored).not.toContain("private search");
    expect(stored).not.toContain(TODO_TASK.title);
    await user.selectOptions(
      screen.getByLabelText("Filter by priority"),
      "all",
    );
    const saved = JSON.parse(stored).presets[0];
    await user.selectOptions(screen.getByLabelText("Saved presets"), saved.id);
    expect(screen.getByRole("searchbox")).toHaveValue("");
    expect(screen.getByLabelText("Filter by priority")).toHaveValue("high");
    await user.click(screen.getByRole("button", { name: "Remove preset" }));
    expect(JSON.parse(localStorage.getItem(PREFERENCES_KEY)!).presets).toEqual(
      [],
    );
  });
  it("validates preset names and handles unavailable browser storage", async () => {
    api();
    const user = userEvent.setup();
    render(<App />);
    await ready();
    await user.click(screen.getByRole("button", { name: "Save preset" }));
    expect(screen.getByRole("alert")).toHaveTextContent("1–40");
    await user.type(screen.getByLabelText("Preset name"), "Same");
    await user.click(screen.getByRole("button", { name: "Save preset" }));
    await user.type(screen.getByLabelText("Preset name"), "same");
    await user.click(screen.getByRole("button", { name: "Save preset" }));
    expect(screen.getByRole("alert")).toHaveTextContent("already exists");
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("Quota");
    });
    await user.selectOptions(screen.getByLabelText("Appearance"), "light");
    expect(
      screen.getByText(/Browser storage is unavailable/),
    ).toBeInTheDocument();
  });
  it("persists visible-page custom order without writing to the API", async () => {
    const mock = api();
    const user = userEvent.setup();
    const first = render(<App />);
    await ready();
    await user.click(screen.getByLabelText("Custom order on this page"));
    await user.click(
      screen.getByRole("button", { name: `Move “${TODO_TASK.title}” down` }),
    );
    const rows = within(
      screen.getByRole("list", { name: "Tasks" }),
    ).getAllByRole("listitem");
    expect(rows[0]).toHaveTextContent(COMPLETED_TASK.title);
    expect(JSON.parse(localStorage.getItem(PREFERENCES_KEY)!).order).toEqual([
      COMPLETED_TASK.id,
      TODO_TASK.id,
    ]);
    expect(
      mock.fetchMock.mock.calls.every(
        ([, init]) => (init?.method ?? "GET") === "GET",
      ),
    ).toBe(true);
    first.unmount();
    render(<App />);
    await ready();
    await user.click(screen.getByLabelText("Custom order on this page"));
    expect(
      within(screen.getByRole("list", { name: "Tasks" })).getAllByRole(
        "listitem",
      )[0],
    ).toHaveTextContent(COMPLETED_TASK.title);
  });
  it("supports real keyboard drag-and-drop with dnd-kit", async () => {
    api();
    const user = userEvent.setup();
    render(<App />);
    await ready();
    await user.click(screen.getByLabelText("Custom order on this page"));
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(
      function (this: HTMLElement) {
        const root = this.closest("[data-task-id]");
        const rows = Array.from(document.querySelectorAll("[data-task-id]"));
        const index = root ? rows.indexOf(root) : 0;
        return new DOMRect(0, Math.max(0, index) * 150, 700, 120);
      },
    );
    screen
      .getByRole("button", { name: `Reorder “${TODO_TASK.title}”` })
      .focus();
    await user.keyboard("[Space]");
    await user.keyboard("n");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    await user.keyboard("[ArrowDown]");
    await user.keyboard("[Space]");
    await waitFor(() =>
      expect(
        within(screen.getByRole("list", { name: "Tasks" })).getAllByRole(
          "listitem",
        )[0],
      ).toHaveTextContent(COMPLETED_TASK.title),
    );
  });
  it("offers discoverable shortcuts, ignores typing and confirms destructive actions", async () => {
    const mock = api();
    const user = userEvent.setup();
    render(<App />);
    await ready();
    await user.keyboard("n");
    expect(
      screen.getByRole("dialog", { name: "Create a task" }),
    ).toBeInTheDocument();
    await user.type(screen.getByRole("textbox", { name: "Title" }), "n?c");
    expect(screen.getAllByRole("dialog")).toHaveLength(1);
    await user.keyboard("[Escape]");
    await user.keyboard("/");
    expect(screen.getByRole("searchbox")).toHaveFocus();
    screen.getByRole("button", { name: "Keyboard shortcuts" }).focus();
    await user.keyboard("?");
    expect(
      screen.getByRole("dialog", { name: "Keyboard shortcuts" }),
    ).toBeInTheDocument();
    await user.keyboard("[Escape]");
    card().focus();
    await user.keyboard("c");
    await waitFor(() => expect(mock.tasks[0]?.status).toBe("completed"));
    card(COMPLETED_TASK.title).focus();
    await user.keyboard("[Delete]");
    expect(screen.getByRole("dialog")).toHaveTextContent("Delete task");
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(mock.tasks).toHaveLength(2);
    fireEvent.keyDown(document, { key: "n", ctrlKey: true });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });
  it("persists subtasks through the API, including on completed parents", async () => {
    const mock = api();
    const user = userEvent.setup();
    const first = render(<App />);
    await ready();
    const row = card(COMPLETED_TASK.title);
    await user.click(within(row).getByText("Subtasks"));
    const input = within(row).getByRole("textbox", {
      name: `New subtask for “${COMPLETED_TASK.title}”`,
    });
    await waitFor(() => expect(input).toBeEnabled());
    await user.type(input, "Write tests");
    await user.click(within(row).getByRole("button", { name: "Add subtask" }));
    const checkbox = await within(row).findByRole("checkbox", {
      name: "Write tests",
    });
    await waitFor(() => expect(checkbox).toBeEnabled());
    await user.click(checkbox);
    await waitFor(() => expect(mock.children[0]?.completed).toBe(true));
    expect(localStorage.getItem(PREFERENCES_KEY) ?? "").not.toContain(
      "Write tests",
    );
    first.unmount();
    render(<App />);
    await ready();
    const restored = card(COMPLETED_TASK.title);
    await user.click(within(restored).getByText("Subtasks"));
    expect(
      await within(restored).findByRole("checkbox", { name: "Write tests" }),
    ).toBeChecked();
    await user.click(
      within(restored).getByRole("button", {
        name: "Rename subtask “Write tests”",
      }),
    );
    const rename = within(restored).getByRole("textbox", {
      name: "Rename subtask “Write tests”",
    });
    await user.clear(rename);
    await user.type(rename, "Document tests");
    await user.click(
      within(restored).getByRole("button", { name: "Save name" }),
    );
    await within(restored).findByRole("checkbox", { name: "Document tests" });
    await user.click(
      within(restored).getByRole("button", {
        name: "Delete subtask “Document tests”",
      }),
    );
    await waitFor(() => expect(mock.children).toHaveLength(0));
    expect(mock.tasks[1]?.status).toBe("completed");
  });
  it("edits priority and due date through the existing API", async () => {
    const mock = api();
    const user = userEvent.setup();
    render(<App />);
    await ready();
    await user.click(
      screen.getByRole("button", { name: `Edit “${TODO_TASK.title}”` }),
    );
    await user.selectOptions(
      screen.getByRole("combobox", { name: "Priority" }),
      "low",
    );
    fireEvent.change(screen.getByLabelText("Due date (local time)"), {
      target: { value: "2027-01-01T10:00" },
    });
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(mock.tasks[0]?.priority).toBe("low"));
    expect(mock.tasks[0]?.dueAt).toBe(
      new Date("2027-01-01T10:00").toISOString(),
    );
  });
  it("loads unfiltered analytics on demand and provides error recovery", async () => {
    const mock = api();
    mock.failAnalytics(true);
    const user = userEvent.setup();
    render(<App />);
    await ready();
    expect(
      mock.fetchMock.mock.calls.some(([url]) =>
        String(url).includes("pagination=cursor"),
      ),
    ).toBe(false);
    await user.click(screen.getByRole("button", { name: "Analytics" }));
    expect(
      await screen.findByText("Analytics unavailable"),
    ).toBeInTheDocument();
    mock.failAnalytics(false);
    await user.click(screen.getByRole("button", { name: "Retry" }));
    expect(
      await screen.findByText("2 tasks · 1 completed · 50% complete"),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/not historical status tracking/),
    ).toBeInTheDocument();
    expect(screen.getAllByRole("meter")).toHaveLength(17);
    await user.click(
      screen.getByRole("button", { name: /To do.*Still open/i }),
    );
    expect(
      screen.getByRole("heading", { name: "Task list" }),
    ).toBeInTheDocument();
    expect(localStorage.getItem(PREFERENCES_KEY) ?? "").not.toContain(
      "completed",
    );
  });
});
