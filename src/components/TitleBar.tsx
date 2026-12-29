import type { Route } from "../types";
import {
  closeWindow,
  minimizeWindow,
  toggleMaximizeWindow,
} from "../lib/window";
import { useSocial } from "../social";
import { useNotifications } from "../notifications";
import { ChevronLeft, ChevronRight, FriendsIcon } from "./Icons";
import Avatar from "./Avatar";
import NavBar from "./NavBar";
import NotificationsMenu from "./NotificationsMenu";
import FriendsDrawer from "./FriendsDrawer";

interface Props {
  route: Route;
  go: (r: Route) => void;
  searchQuery: string;
  onSearchQuery: (q: string) => void;
  openGame: (id: string) => void;
  openApp: (id: number) => void;
  openIgdb: (id: number) => void;
  openRawg: (id: number) => void;
  back: () => void;
  forward: () => void;
  canBack: boolean;
  canForward: boolean;
}

export default function TitleBar(p: Props) {
  const { drawerOpen, setDrawerOpen, pendingCount } = useSocial();
  const { unreadCount, open: notifOpen, setOpen: setNotifOpen, markAllRead } = useNotifications();
  return (
    <header className="titlebar" data-tauri-drag-region>
      <div className="lights">
        <button className="tl tl-close" aria-label="Close" onClick={closeWindow}>
          <svg viewBox="0 0 12 12" aria-hidden="true">
            <path d="M3.2 3.2l5.6 5.6M8.8 3.2l-5.6 5.6" />
          </svg>
        </button>
        <button className="tl tl-min" aria-label="Minimize" onClick={minimizeWindow}>
          <svg viewBox="0 0 12 12" aria-hidden="true">
            <path d="M2.8 6h6.4" />
          </svg>
        </button>
        <button className="tl tl-max" aria-label="Maximize" onClick={toggleMaximizeWindow}>
          <svg viewBox="0 0 12 12" aria-hidden="true">
            <path d="M3 8.8l5.8-5.8M5.6 3h3.2v3.2M6.4 9H3.2V5.8" />
          </svg>
        </button>
      </div>

      <button className="glass round hist hist-back" aria-label="Back" disabled={!p.canBack} onClick={p.back}>
        <ChevronLeft />
      </button>
      <button className="glass round hist hist-fwd" aria-label="Forward" disabled={!p.canForward} onClick={p.forward}>
        <ChevronRight />
      </button>
      <span className="titlebar-brand" aria-hidden="true">Cinder</span>

      <NavBar route={p.route} go={p.go} searchQuery={p.searchQuery} onSearchQuery={p.onSearchQuery} openGame={p.openGame} openApp={p.openApp} openIgdb={p.openIgdb} openRawg={p.openRawg} />

      <div className="right">
        <button
          className={"glass round notif-btn" + (notifOpen ? " open" : "")}
          aria-label="Notifications"
          title="Notifications"
          onClick={() => {
            const next = !notifOpen;
            if (next) setDrawerOpen(false);
            setNotifOpen(next);
            if (next && unreadCount > 0) markAllRead();
          }}
        >
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9" />
            <path d="M13.73 21a2 2 0 0 1-3.46 0" />
          </svg>
          {unreadCount > 0 && <i className="dot" />}
        </button>
        <button
          className={"glass round friends" + (drawerOpen ? " open" : "")}
          aria-label="Friends"
          title="Friends"
          onClick={() => {
            const next = !drawerOpen;
            if (next) setNotifOpen(false);
            setDrawerOpen(next);
          }}
        >
          <FriendsIcon />
          {pendingCount > 0 && <i className="dot" />}
        </button>
        <button className="glass round profile-btn" aria-label="Profile" onClick={() => p.go({ page: "profile" })}>
          <Avatar size={30} />
        </button>
        <NotificationsMenu go={p.go} />
        <FriendsDrawer
          open={drawerOpen}
          onClose={() => setDrawerOpen(false)}
          onOpenFriend={(uid) => p.go({ page: "friend", friendUid: uid })}
          onOpenFull={() => p.go({ page: "friends" })}
          onGoAccount={() => p.go({ page: "settings", section: "account" })}
        />
      </div>
    </header>
  );
}
