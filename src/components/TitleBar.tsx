import type { Route } from "../types";
import {
  closeWindow,
  minimizeWindow,
  toggleMaximizeWindow,
} from "../lib/window";
import { useSocial } from "../social";
import { ChevronLeft, ChevronRight, FriendsIcon } from "./Icons";
import Avatar from "./Avatar";
import NavBar from "./NavBar";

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
  const { setDrawerOpen, pendingCount } = useSocial();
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

      <NavBar route={p.route} go={p.go} searchQuery={p.searchQuery} onSearchQuery={p.onSearchQuery} openGame={p.openGame} openApp={p.openApp} openIgdb={p.openIgdb} openRawg={p.openRawg} />

      <div className="right">
        <button
          className="glass round friends"
          aria-label="Friends"
          title="Friends"
          onClick={() => setDrawerOpen(true)}
        >
          <FriendsIcon />
          {pendingCount > 0 && <i className="dot" />}
        </button>
        <button className="glass round profile-btn" aria-label="Profile" onClick={() => p.go({ page: "profile" })}>
          <Avatar size={30} />
        </button>
      </div>
    </header>
  );
}
