import { useEffect, useState } from "react";
import { getTaskFacts } from "../api/client";
import { toApiError, type ApiError } from "../api/error";
import { summarize, type Analytics as AnalyticsData } from "../lib/analytics";
import { ApiErrorNotice } from "./ApiErrorNotice";
export function Analytics({ refreshKey }: { refreshKey: number }) {
  const [version, setVersion] = useState(0);
  const [state, setState] = useState<{
    data: AnalyticsData | null;
    error: ApiError | null;
    key: string | null;
  }>({ data: null, error: null, key: null });
  const key = `${version}:${refreshKey}`,
    loading = state.key !== key;
  useEffect(() => {
    const controller = new AbortController();
    getTaskFacts(controller.signal)
      .then((facts) => {
        if (!controller.signal.aborted)
          setState({ data: summarize(facts), error: null, key });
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
  }, [key]);
  const data = state.data;
  return (
    <section
      className="panel analytics"
      aria-labelledby="analytics-title"
      aria-busy={loading}
    >
      <div className="panel-heading">
        <div>
          <h2 id="analytics-title">Task analytics</h2>
          <p>Current API data · local calendar dates · up to 10,000 tasks</p>
        </div>
        <button
          className="button button--quiet"
          disabled={loading}
          onClick={() => setVersion((value) => value + 1)}
          type="button"
        >
          Refresh analytics
        </button>
      </div>
      {loading ? <p role="status">Loading analytics…</p> : null}
      {state.error ? (
        <ApiErrorNotice
          error={state.error}
          onRetry={() => setVersion((value) => value + 1)}
        />
      ) : null}
      {data ? (
        <>
          <p className="analytics-summary">
            {data.total} tasks · {data.completed} completed ·{" "}
            {data.total ? Math.round((100 * data.completed) / data.total) : 0}%
            complete
          </p>
          <div className="analytics-grid">
            <section aria-labelledby="cohort-title">
              <h3 id="cohort-title">Completion by creation day</h3>
              <p className="workspace-note">
                Of tasks created each day in the last 14 days, how many are
                completed now. This is not historical status tracking.
              </p>
              <ol className="cohort-chart">
                {data.cohorts.map((day) => (
                  <li key={day.day}>
                    <span>{day.label}</span>
                    <meter
                      aria-label={`${day.label}: ${day.completed} of ${day.created} completed`}
                      min={0}
                      max={100}
                      value={day.rate}
                    />
                    <span>{day.created ? `${day.rate}%` : "—"}</span>
                  </li>
                ))}
              </ol>
            </section>
            <section aria-labelledby="priority-title">
              <h3 id="priority-title">Tasks by priority</h3>
              <ul className="priority-chart">
                {(["high", "medium", "low"] as const).map((priority) => (
                  <li key={priority}>
                    <span>{priority}</span>
                    <meter
                      aria-label={`${priority} priority tasks`}
                      min={0}
                      max={Math.max(1, data.total)}
                      value={data.byPriority[priority]}
                    />
                    <strong>{data.byPriority[priority]}</strong>
                  </li>
                ))}
              </ul>
              <h3 id="due-title">Upcoming due dates</h3>
              <p className="workspace-note">
                Open tasks due over the next 28 days. Counts are shown on every
                date.
              </p>
              <ul className="due-heatmap" aria-labelledby="due-title">
                {data.dueDays.map((day) => (
                  <li
                    key={day.day}
                    data-intensity={
                      day.due === 0 ? "0" : day.due < 3 ? "1" : "2"
                    }
                    aria-label={`${day.label}: ${day.due} open tasks due`}
                  >
                    <span>{day.label}</span>
                    <strong>{day.due}</strong>
                  </li>
                ))}
              </ul>
            </section>
          </div>
        </>
      ) : null}
    </section>
  );
}
