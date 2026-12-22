import { useEffect, useRef, useState } from "react";
import type { Page, Route } from "../types";
import { useLibrary } from "../library";
import { igdbCreds, igdbSearch } from "../lib/igdb";
import { rawgSearch } from "../lib/rawg";
import { steamSearch } from "../lib/steam";
import { useSettings } from "../settings";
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

interface Suggestion {
  key: string;
  title: string;
  tag: string;
  run: () => void;
}

interface Props {
  route: Route;
  go: (r: Route) => void;
  openGame: (id: string) => void;
  openApp: (id: number) => void;
  openIgdb: (id: number) => void;
  openRawg: (id: number) => void;
}

interface Hit {
  key: string;
  title: string;
  tag: string;
  open: () => void;
}

export default function NavBar({ route, go, openGame, openApp, openIgdb, openRawg }: Props) {
  const { settings } = useSettings();
  const { games } = useLibrary();
  const { hasUpdate } = useUpdates();
  const capRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const [pressed, setPressed] = useState(false);
  const [drag, setDrag] = useState<number | null>(null);
  const [open, setOpen] = useState(false);
  const [chosen, setChosen] = useState(false);
  const [q, setQ] = useState("");
  const [storeHits, setStoreHits] = useState<Hit[]>([]);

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
    setChosen(false);
    setQ("");
    setPressed(false);
    window.setTimeout(() => inputRef.current?.focus(), 250);
  };
  const closeSearch = () => {
    setOpen(false);
    setChosen(false);
    setQ("");
    go({ page: "home" });
  };

  // Search every store (IGDB) as you type, after a short pause. Without IGDB keys,
  // the Steam store is searched instead.
  useEffect(() => {
    if (!open || chosen || q.trim().length < 2) {
      setStoreHits([]);
      return;
    }
    const term = q.trim();
    const keys = igdbCreds(settings);
    const t = window.setTimeout(() => {
      const job: Promise<Hit[]> = igdbSearch(keys, term)
        .then((r) =>
          r.map((c) => ({ key: `igdb-${c.id}`, title: c.name, tag: "IGDB", open: () => openIgdb(c.id) }))
        )
        .catch(() =>
          rawgSearch("", term)
            .then((r) =>
              r.map((c) => ({ key: `rawg-${c.id}`, title: c.name, tag: "RAWG", open: () => openRawg(c.id) }))
            )
            .catch(() =>
              steamSearch(term).then((r) =>
                r.map((c) => ({ key: `app-${c.id}`, title: c.name, tag: "Steam", open: () => openApp(c.id) }))
              )
            )
        );
      job.then(setStoreHits).catch(() => setStoreHits([]));
    }, 350);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q, open, chosen, settings.igdbClientId, settings.igdbClientSecret, settings.rawgKey]);

  const pick = (title: string, run: () => void) => {
    setQ(title);
    setChosen(true);
    run();
  };

  const needle = q.trim().toLowerCase();
  const own: Suggestion[] = games
    .filter((g) => g.title.toLowerCase().includes(needle))
    .slice(0, 4)
    .map((g) => ({
      key: g.id,
      title: g.title,
      tag: "Library",
      run: () => pick(g.title, () => openGame(g.id)),
    }));
  const ownTitles = new Set(own.map((s) => s.title.toLowerCase()));
  const store: Suggestion[] = storeHits
    .filter((h) => !ownTitles.has(h.title.toLowerCase()))
    .slice(0, 4)
    .map((h) => ({
      key: h.key,
      title: h.title,
      tag: h.tag,
      run: () => pick(h.title, h.open),
    }));
  const suggestions = [...own, ...store];
  const showSuggestions = open && !chosen && suggestions.length > 0;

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
          value={q}
          tabIndex={open ? 0 : -1}
          style={{ opacity: open ? 1 : 0, pointerEvents: open ? "auto" : "none" }}
          onChange={(e) => {
            setQ(e.target.value);
            setChosen(false);
          }}
          onKeyDown={(e) => {
            if (e.key === "Escape") closeSearch();
            if (e.key === "Enter" && suggestions[0]) suggestions[0].run();
          }}
        />
        {!open && (
          <button className="nav-search-open" aria-label="Open search" onClick={openSearch} />
        )}
      </div>

      {showSuggestions && (
        <div className="glass suggestions" style={{ left: "calc(50% - 208px)" }}>
          {suggestions.map((s) => (
            <button key={s.key} onClick={s.run}>
              <span>{s.title}</span>
              <span className="sug-tag">{s.tag}</span>
            </button>
          ))}
        </div>
      )}
    </>
  );
}
