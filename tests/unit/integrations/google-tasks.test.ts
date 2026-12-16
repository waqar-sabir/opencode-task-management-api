import { describe, expect, it, vi } from "vitest";

import {
  ConnectorError,
  ConnectorRateLimitedError,
  ConnectorUnauthorizedError,
  GoogleTasksConnector,
} from "../../../src/integrations/google-tasks.js";

function makeConnector(
  config: { accessToken: string; taskListId?: string },
  fetchImpl: typeof globalThis.fetch = vi.fn() as unknown as typeof globalThis.fetch,
) {
  return new GoogleTasksConnector(config, fetchImpl);
}

describe("GoogleTasksConnector", () => {
  describe("isConfigured", () => {
    it("returns true when an access token is present", () => {
      const connector = makeConnector({ accessToken: "ya29.token" });
      expect(connector.isConfigured()).toBe(true);
    });

    it("returns false when no access token is present", () => {
      const connector = makeConnector({ accessToken: "" });
      expect(connector.isConfigured()).toBe(false);
    });
  });

  describe("pullSync", () => {
    it("maps Google tasks into connector tasks and returns nextPageToken", async () => {
      const fetch = vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        json: async () => ({
          items: [
            {
              id: "task-1",
              title: "Buy milk",
              notes: "whole",
              status: "needsAction",
              updated: "2026-11-25T10:00:00Z",
            },
            {
              id: "task-2",
              title: "Write report",
              status: "completed",
              updated: "2026-11-25T11:00:00Z",
            },
          ],
          nextPageToken: "page-2",
        }),
      });

      const connector = makeConnector({ accessToken: "ya29.token" }, fetch);
      const result = await connector.pullSync();

      expect(result.tasks).toEqual([
        {
          externalId: "task-1",
          title: "Buy milk",
          description: "whole",
          status: "todo",
          updatedAt: "2026-11-25T10:00:00Z",
        },
        {
          externalId: "task-2",
          title: "Write report",
          description: "",
          status: "completed",
          updatedAt: "2026-11-25T11:00:00Z",
        },
      ]);
      expect(result.nextCursor).toBe("page-2");
      expect(fetch).toHaveBeenCalledWith(
        expect.stringContaining("/lists/@default/tasks"),
        expect.objectContaining({
          headers: expect.objectContaining({
            Authorization: "Bearer ya29.token",
          }),
        }),
      );
    });

    it("uses the returned cursor to retrieve the next page", async () => {
      const fetch = vi
        .fn()
        .mockResolvedValueOnce({
          ok: true,
          status: 200,
          json: async () => ({ nextPageToken: "page+2" }),
        })
        .mockResolvedValueOnce({
          ok: true,
          status: 200,
          json: async () => ({
            items: [
              {
                id: "second-page",
                title: "Later task",
                status: "needsAction",
                updated: "2026-12-16T00:00:00Z",
              },
            ],
          }),
        });
      const connector = makeConnector({ accessToken: "token" }, fetch);
      const first = await connector.pullSync(null);
      const second = await connector.pullSync(first.nextCursor);
      expect(
        new URL(String(fetch.mock.calls[0]?.[0])).searchParams.has("pageToken"),
      ).toBe(false);
      expect(
        new URL(String(fetch.mock.calls[1]?.[0])).searchParams.get("pageToken"),
      ).toBe("page+2");
      expect(second.tasks[0]?.externalId).toBe("second-page");
      expect(second.nextCursor).toBeNull();
    });

    it("returns an empty list and null cursor when nothing matches", async () => {
      const fetch = vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        json: async () => ({ items: [], nextPageToken: undefined }),
      });

      const connector = makeConnector({ accessToken: "ya29.token" }, fetch);
      const result = await connector.pullSync();

      expect(result.tasks).toEqual([]);
      expect(result.nextCursor).toBeNull();
    });
  });

  describe("pushEvents", () => {
    it("creates a task for task.created events", async () => {
      const fetch = vi
        .fn()
        .mockResolvedValue({ ok: true, status: 200, json: async () => ({}) });
      const connector = makeConnector({ accessToken: "ya29.token" }, fetch);

      await connector.pushEvents([
        {
          id: "evt-1",
          type: "task.created",
          payload: { title: "New task", description: "", status: "todo" },
        },
      ]);

      expect(fetch).toHaveBeenCalledWith(
        expect.stringContaining("/lists/@default/tasks"),
        expect.objectContaining({
          method: "POST",
          body: JSON.stringify({
            title: "New task",
            notes: "",
            status: "needsAction",
          }),
        }),
      );
    });

    it("preserves completed status when creating a completed task", async () => {
      const fetch = vi
        .fn()
        .mockResolvedValue({ ok: true, status: 200, json: async () => ({}) });
      const connector = makeConnector({ accessToken: "token" }, fetch);
      await connector.pushEvents([
        {
          id: "event",
          type: "task.created",
          payload: { title: "Done", description: "", status: "completed" },
        },
      ]);
      const init = fetch.mock.calls[0]?.[1] as RequestInit;
      expect(JSON.parse(String(init.body))).toMatchObject({
        status: "completed",
      });
    });

    it("completes a task for task.completed events", async () => {
      const fetch = vi
        .fn()
        .mockResolvedValue({ ok: true, status: 200, json: async () => ({}) });
      const connector = makeConnector({ accessToken: "ya29.token" }, fetch);

      await connector.pushEvents([
        {
          id: "evt-2",
          type: "task.completed",
          payload: { externalId: "task-42" },
        },
      ]);

      expect(fetch).toHaveBeenCalledWith(
        expect.stringContaining("/lists/@default/tasks/task-42"),
        expect.objectContaining({
          method: "PATCH",
          body: JSON.stringify({ status: "completed" }),
        }),
      );
    });

    it("ignores unknown event types without throwing", async () => {
      const fetch = vi.fn().mockResolvedValue({
        ok: true,
        status: 204,
        json: async () => undefined,
      });
      const connector = makeConnector({ accessToken: "ya29.token" }, fetch);

      await expect(
        connector.pushEvents([
          { id: "evt-3", type: "task.deleted", payload: {} },
        ]),
      ).resolves.toBeUndefined();
      expect(fetch).not.toHaveBeenCalled();
    });

    it("propagates delivery failures so the outbox dispatcher can retry", async () => {
      const fetch = vi.fn().mockRejectedValue(new Error("boom"));
      const connector = makeConnector({ accessToken: "ya29.token" }, fetch);

      await expect(
        connector.pushEvents([
          {
            id: "evt-1",
            type: "task.created",
            payload: { title: "A", description: "", status: "todo" },
          },
        ]),
      ).rejects.toThrow("boom");
      expect(fetch).toHaveBeenCalledTimes(1);
    });
  });

  describe("error mapping", () => {
    it("throws ConnectorUnauthorizedError on 401", async () => {
      const fetch = vi.fn().mockResolvedValue({
        ok: false,
        status: 401,
        text: async () => "invalid_credentials",
      });
      const connector = makeConnector({ accessToken: "bad" }, fetch);

      await expect(connector.pullSync()).rejects.toBeInstanceOf(
        ConnectorUnauthorizedError,
      );
    });

    it("throws ConnectorRateLimitedError on 429", async () => {
      const fetch = vi.fn().mockResolvedValue({
        ok: false,
        status: 429,
        text: async () => "rate limited",
      });
      const connector = makeConnector({ accessToken: "ya29.token" }, fetch);

      await expect(connector.pullSync()).rejects.toBeInstanceOf(
        ConnectorRateLimitedError,
      );
    });

    it("throws ConnectorError on other non-ok responses", async () => {
      const fetch = vi.fn().mockResolvedValue({
        ok: false,
        status: 500,
        text: async () => "internal error",
      });
      const connector = makeConnector({ accessToken: "ya29.token" }, fetch);

      await expect(connector.pullSync()).rejects.toBeInstanceOf(ConnectorError);
    });
  });
});
