import { Modal } from "./Modal";
export function ShortcutHelp({ onClose }: { onClose: () => void }) {
  return (
    <Modal open title="Keyboard shortcuts" onClose={onClose}>
      <dl className="shortcut-list">
        {[
          ["n", "New task"],
          ["/", "Focus search"],
          ["f", "Focus status filters"],
          ["c", "Complete the focused task"],
          ["Delete", "Confirm deletion of the focused task"],
          ["?", "Open this help"],
        ].map(([key, label]) => (
          <div key={key}>
            <dt>
              <kbd>{key}</kbd>
            </dt>
            <dd>{label}</dd>
          </div>
        ))}
      </dl>
      <p className="workspace-note">
        Focus a task card or one of its actions to use task shortcuts. Shortcuts
        pause while typing or using a dialog. For custom order, focus a drag
        handle and press Space, use arrows, then Space to drop; Escape cancels.
      </p>
    </Modal>
  );
}
