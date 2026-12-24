import { useRef, useState } from "react";
import type { Page, Route } from "../types";
import { useUpdates } from "../updates";
import { HomeIcon, SearchIcon } from "./Icons";

const TABS: { id: Page; label: string }[] = [
  { id: "home", label: "Home" },
  { id: "catalogue", label: "Catalogue" },
  { id: "library", label: "Library" },
  { id: "downloads", label: "Downloads" },
  { id: "settings", label: "Settings" },
];
const TAB_W = 100;
const CAP_W = TAB_W * TABS.length + 10;

interface Props {
  route: Route;
  go: (r: Route) => void;
  searchQuery: string;
  onSearchQuery: (q: string) => void;
  openGame: (id: string) => void;
  openApp: (id: number) => void;
  openIgdb: (id: number) => void;
  openRawg: (id: number) => void;
}

export default function NavBar({ route, go, searchQuery, onSearchQuery }: Props) {
  const { hasUpdate } = useUpdates();
  const capRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const [pressed, setPressed] = useState(false);
  const [drag, setDrag] = useState<number | null>(null);
  const [open, setOpen] = useState(false);

  // A game page belongs to the tab it was opened from.
  const activePage: Page = route.page === "game" ? route.from ?? "home" : route.page;
  const inTabs = TABS.some((t) => t.id === activePage);
  const routeIndex = Math.max(0, TABS.findIndex((t) => t.id === activePage));
  const lensIndex = drag ?? routeIndex;

  const indexFromX = (clientX: number) => {
    const el = capRef.current;
    if (!el) return routeIndex;
    const r = el.getBoundingClientRect();
    const x = ((clientX - r.left) / r.width) * CAP_W - 5;
    return Math.max(0, Math.min(TABS.length - 1, Math.floor(x / TAB_W)));
  };

  // Press a tab: the lens swells and follows the pointer. Release: go there.
  const commit = () => {
    if (!pressed) return;
    setPressed(false);
    if (drag !== null) go({ page: TABS[drag].id });
    setDrag(null);
  };

  const openSearch = () => {
    setOpen(true);
    setPressed(false);
    onSearchQuery("");
    go({ page: "search" });
    window.setTimeout(() => inputRef.current?.focus(), 220);
  };
  const closeSearch = () => {
    setOpen(false);
    onSearchQuery("");
    go({ page: "home" });
  };

  return (
    <>
      <div
        ref={capRef}
        className="nav-cap"
        style={{
          left: `calc(50% - ${open ? 262 : 282}px)`,
          width: open ? 46 : CAP_W,
        }}
        onPointerMove={(e) => pressed && setDrag(indexFromX(e.clientX))}
        onPointerUp={commit}
        onPointerLeave={commit}
      >
        <div className="glass nav-bg" />
        <div
          className={"lens" + (pressed ? " pressed" : "")}
          style={{
            left: 5 + lensIndex * TAB_W,
            opacity: open || (!inTabs && drag === null) ? 0 : 1,
          }}
        />
        <nav
          aria-label="Primary"
          className="tabs"
          style={{ opacity: open ? 0 : 1, pointerEvents: open ? "none" : "auto" }}
        >
          {TABS.map((t, i) => (
            <button
              key={t.id}
              className={"tab" + (i === lensIndex && (inTabs || drag !== null) ? " on" : "")}
              style={{ left: 5 + i * TAB_W }}
              aria-current={activePage === t.id ? "page" : undefined}
              tabIndex={open ? -1 : 0}
              onPointerDown={() => {
                setPressed(true);
                setDrag(i);
              }}
              // Keyboard activation (Enter/Space) arrives as a click with detail 0.
              onClick={(e) => e.detail === 0 && go({ page: t.id })}
            >
              {t.label}
              {t.id === "settings" && hasUpdate && (
                <i className="tab-dot" aria-label="Update available" />
              )}
            </button>
          ))}
        </nav>
        <div className="nav-rim" />
        <button
          className="nav-home"
          aria-label="Back to Home"
          tabIndex={open ? 0 : -1}
          onClick={closeSearch}
          style={{ opacity: open ? 1 : 0, pointerEvents: open ? "auto" : "none" }}
        >
          <HomeIcon />
        </button>
      </div>

      <div
        className="glass nav-search"
        style={{
          left: `calc(50% + ${open ? -208 : 236}px)`,
          width: open ? 470 : 46,
        }}
      >
        <span className="nav-search-icon"><SearchIcon /></span>
        <input
          ref={inputRef}
          type="text"
          aria-label="Search games"
          placeholder="Search games"
          spellCheck={false}
          autoComplete="off"
          value={searchQuery}
          tabIndex={open ? 0 : -1}
          style={{ opacity: open ? 1 : 0, pointerEvents: open ? "auto" : "none" }}
          onChange={(e) => {
            onSearchQuery(e.target.value);
            if (route.page !== "search") go({ page: "search" });
          }}
          onKeyDown={(e) => {
            if (e.key === "Escape") closeSearch();
          }}
        />
        {!open && (
          <button className="nav-search-open" aria-label="Open search" onClick={openSearch} />
        )}
      </div>
    </>
  );
}
