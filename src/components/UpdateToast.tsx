import { useUpdates } from "../updates";

interface Props {
  onView: () => void;
}

/** Floating smoked-glass notification shown when a signed Cinder update is ready. */
export default function UpdateToast({ onView }: Props) {
  const { info, toastVisible, dismissToast } = useUpdates();
  if (!toastVisible || !info?.version) return null;

  return (
    <aside className="glass update-toast" role="status" aria-live="polite">
      <span className="upd-toast-ico" aria-hidden="true">
        <svg
          width="18"
          height="18"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.9"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path d="M12 3v12m0 0l-4-4m4 4l4-4" />
          <path d="M5 17v1a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-1" />
        </svg>
      </span>
      <div className="upd-toast-copy">
        <strong>Cinder v{info.version} available</strong>
        <span>Ready to install in Settings</span>
      </div>
      <div className="upd-toast-actions">
        <button
          className="glass pill upd-toast-btn"
          onClick={() => {
            dismissToast();
            onView();
          }}
        >
          View
        </button>
        <button
          className="upd-toast-close"
          aria-label="Dismiss update notification"
          onClick={dismissToast}
        >
          ×
        </button>
      </div>
    </aside>
  );
}
