import { useState } from "react";
import {
  DndContext,
  KeyboardSensor,
  PointerSensor,
  closestCenter,
  useSensor,
  useSensors,
} from "@dnd-kit/core";
import {
  SortableContext,
  useSortable,
  sortableKeyboardCoordinates,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import type { Task } from "../api/types";
import { TaskRow } from "./TaskRow";
interface Props {
  tasks: readonly Task[];
  loading: boolean;
  busyIds: ReadonlySet<string>;
  onComplete: (task: Task) => void;
  onEdit: (task: Task) => void;
  onDelete: (task: Task) => void;
  manual?: boolean;
  onReorder?: (active: string, over: string) => void;
}
function SortableRow({
  task,
  index,
  props,
}: {
  task: Task;
  index: number;
  props: Props;
}) {
  const busy = props.busyIds.has(task.id),
    disabled = busy || props.loading;
  const {
    attributes,
    listeners,
    setNodeRef,
    setActivatorNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id: task.id, disabled: !props.manual || disabled });
  return (
    <li
      ref={setNodeRef}
      className={`sortable-task${isDragging ? " is-dragging" : ""}`}
      style={{ transform: CSS.Transform.toString(transform), transition }}
      tabIndex={0}
      data-task-id={task.id}
      aria-label={`Task “${task.title}”`}
      aria-keyshortcuts="c Delete"
    >
      <TaskRow
        task={task}
        busy={busy}
        onComplete={props.onComplete}
        onEdit={props.onEdit}
        onDelete={props.onDelete}
        controls={
          props.manual ? (
            <div className="reorder-controls">
              <button
                type="button"
                ref={setActivatorNodeRef}
                {...attributes}
                {...listeners}
                aria-label={`Reorder “${task.title}”`}
                disabled={disabled}
                className="drag-handle"
                title="Drag or press Space and use arrows"
              >
                ⠿
              </button>
              <button
                type="button"
                className="move-button"
                aria-label={`Move “${task.title}” up`}
                disabled={disabled || index === 0}
                onClick={() =>
                  props.onReorder?.(task.id, props.tasks[index - 1]!.id)
                }
              >
                ↑
              </button>
              <button
                type="button"
                className="move-button"
                aria-label={`Move “${task.title}” down`}
                disabled={disabled || index === props.tasks.length - 1}
                onClick={() =>
                  props.onReorder?.(task.id, props.tasks[index + 1]!.id)
                }
              >
                ↓
              </button>
            </div>
          ) : null
        }
      />
    </li>
  );
}
export function TaskList(props: Props) {
  const { tasks, loading } = props;
  const [announcement, setAnnouncement] = useState("");
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 8 } }),
    useSensor(KeyboardSensor, {
      coordinateGetter: sortableKeyboardCoordinates,
    }),
  );
  if (loading && !tasks.length)
    return (
      <ul aria-busy="true" aria-label="Loading tasks" className="task-list">
        {Array.from({ length: 4 }, (_, index) => (
          <li
            aria-hidden="true"
            className="task-card task-card--skeleton"
            key={index}
          >
            <span className="skeleton skeleton--circle" />
            <span className="skeleton-lines">
              <span className="skeleton skeleton--title" />
              <span className="skeleton skeleton--text" />
            </span>
          </li>
        ))}
      </ul>
    );
  const label = (id: string | number) =>
    tasks.find((task) => task.id === id)?.title ?? "task";
  return (
    <DndContext
      sensors={sensors}
      collisionDetection={closestCenter}
      accessibility={{
        screenReaderInstructions: {
          draggable:
            "Press Space to pick up a task, arrows to move, Space to drop, Escape to cancel.",
        },
        announcements: {
          onDragStart: ({ active }) => `Picked up ${label(active.id)}.`,
          onDragOver: ({ active, over }) =>
            over ? `${label(active.id)} over ${label(over.id)}.` : undefined,
          onDragEnd: ({ active, over }) =>
            over
              ? `Moved ${label(active.id)} next to ${label(over.id)}.`
              : "Reorder cancelled.",
          onDragCancel: () => "Reorder cancelled.",
        },
      }}
      onDragEnd={({ active, over }) => {
        if (props.manual && over && active.id !== over.id) {
          props.onReorder?.(String(active.id), String(over.id));
          setAnnouncement(`Custom order updated for ${label(active.id)}.`);
        }
      }}
    >
      <SortableContext
        items={tasks.map((task) => task.id)}
        strategy={verticalListSortingStrategy}
      >
        <ul
          aria-busy={loading}
          aria-label="Tasks"
          className={`task-list${loading ? " is-refreshing" : ""}`}
        >
          {tasks.map((task, index) => (
            <SortableRow
              key={task.id}
              task={task}
              index={index}
              props={props}
            />
          ))}
        </ul>
      </SortableContext>
      <p className="sr-only" role="status">
        {announcement}
      </p>
    </DndContext>
  );
}
