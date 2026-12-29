import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { downloadsOpenPath } from "../lib/downloads";
import { useNotifications, type NotifKind } from "../notifications";
import { useSocial } from "../social";
import type { Route } from "../types";

function relTime(ts: number): string {
  const diff = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diff < 45) return "Just now";
  if (diff < 3600) return `${Math.floor(diff / 60)}m ago`;
  if (diff < 86400) return `${Math.floor(diff / 3600)}h ago`;
  return `${Math.floor(diff / 86400)}d ago`;
}

function NotifGlyph({ kind }: { kind: NotifKind }) {
  if (kind === "friend_request") {
    return (
      <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" />
        <circle cx="9" cy="7" r="4" />
        <path d="M19 8v6M16 11h6" />
      </svg>
    );
  }
  if (kind === "download_error") {
    return (
      <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <circle cx="12" cy="12" r="9" />
        <path d="M12 8v4M12 16h.01" />
      </svg>
    );
  }
  return (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M12 3v12" />
      <path d="m7 10 5 5 5-5" />
      <path d="M5 20h14" />
    </svg>
  );
}

export default function NotificationsMenu({ go }: { go: (r: Route) => void }) {
  const { items, unreadCount, open, setOpen, markAllRead, removeOne, clearAll } = useNotifications();
  const { setDrawerOpen } = useSocial();
  const ref = useRef<HTMLDivElement>(null);
  const [rendered, setRendered] = useState(open);
  const [closing, setClosing] = useState(false);

  useEffect(() => {
    if (open) {
      setRendered(true);
      setClosing(false);
    } else if (rendered) {
      setClosing(true);
      const t = window.setTimeout(() => {
        setRendered(false);
        setClosing(false);
      }, 280);
      return () => window.clearTimeout(t);
    }
  }, [open, rendered]);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) {
        const bell = (e.target as HTMLElement)?.closest?.(".notif-btn");
        if (!bell) setOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    window.addEventListener("mousedown", onDown);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("mousedown", onDown);
      window.removeEventListener("keydown", onKey);
    };
  }, [open, setOpen]);

  if (!rendered) return null;

  return (
    <>
      {createPortal(
        <div
          className={"notif-scrim" + (closing ? " closing" : "")}
          aria-hidden="true"
          onClick={() => setOpen(false)}
        />,
        document.body
      )}
      <div
        ref={ref}
        className={"notif-pop" + (closing ? " closing" : "")}
        role="dialog"
        aria-label="Notifications"
      >
      <div className="notif-head">
        <h2>Notifications</h2>
        <div className="notif-head-actions">
          {unreadCount > 0 && (
            <button type="button" className="notif-link" onClick={markAllRead}>
              Mark read
            </button>
          )}
          {items.length > 0 && (
            <button type="button" className="notif-link" onClick={clearAll}>
              Clear
            </button>
          )}
        </div>
      </div>

      {items.length === 0 ? (
        <div className="notif-empty">
          <p>You're all caught up!</p>
          <span>Friend requests and completed downloads will show up here.</span>
        </div>
      ) : (
        <div className="notif-list">
          {items.map((n) => (
            <div
              key={n.id}
              className={"notif-item" + (n.read ? "" : " unread")}
              onClick={() => {
                if (n.kind === "friend_request") {
                  setOpen(false);
                  setDrawerOpen(true);
                } else if (n.kind === "download_done" || n.kind === "download_error") {
                  setOpen(false);
                  go({ page: "downloads" });
                }
              }}
            >
              <div className={"notif-ico " + n.kind} aria-hidden="true">
                <NotifGlyph kind={n.kind} />
              </div>
              <div className="notif-copy">
                <div className="notif-top">
                  <strong>{n.title}</strong>
                  <time>{relTime(n.createdAt)}</time>
                </div>
                <p>{n.body}</p>
                {n.openPath && (
                  <button
                    type="button"
                    className="notif-action"
                    onClick={(e) => {
                      e.stopPropagation();
                      void downloadsOpenPath(n.openPath!, Boolean(n.openSelect));
                    }}
                  >
                    Open folder
                  </button>
                )}
              </div>
              <button
                type="button"
                className="notif-dismiss"
                aria-label="Dismiss notification"
                onClick={(e) => {
                  e.stopPropagation();
                  removeOne(n.id);
                }}
              >
                ×
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
    </>
  );
}
