import type { Route } from "../types";
import {
  closeWindow,
  minimizeWindow,
  toggleMaximizeWindow,
} from "../lib/window";
import { ChevronLeft, ChevronRight, FriendsIcon } from "./Icons";
import Avatar from "./Avatar";
import NavBar from "./NavBar";

interface Props {
  route: Route;
  go: (r: Route) => void;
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
  return (
    <header className="titlebar" data-tauri-drag-region>
      <div className="lights">
        <button className="tl tl-close" aria-label="Close" onClick={closeWindow} />
        <button className="tl tl-min" aria-label="Minimize" onClick={minimizeWindow} />
        <button className="tl tl-max" aria-label="Maximize" onClick={toggleMaximizeWindow} />
      </div>

      <button className="glass round hist hist-back" aria-label="Back" disabled={!p.canBack} onClick={p.back}>
        <ChevronLeft />
      </button>
      <button className="glass round hist hist-fwd" aria-label="Forward" disabled={!p.canForward} onClick={p.forward}>
        <ChevronRight />
      </button>

      <NavBar route={p.route} go={p.go} openGame={p.openGame} openApp={p.openApp} openIgdb={p.openIgdb} openRawg={p.openRawg} />

      <div className="right">
        <button className="glass round friends" aria-label="Friends" title="Friends (coming soon)">
          <FriendsIcon />
          <i className="dot" />
        </button>
        <button className="glass round profile-btn" aria-label="Profile" onClick={() => p.go({ page: "profile" })}>
          <Avatar size={30} />
        </button>
      </div>
    </header>
  );
}
