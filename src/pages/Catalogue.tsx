import { useEffect, useMemo, useRef, useState } from "react";
import Poster from "../components/Poster";
import Rail from "../components/Rail";
import { useLibrary } from "../library";
import { coverUrls } from "../lib/art";
import { SOURCE_LABEL, tidy } from "../lib/format";
import { igdbCreds, igdbLists, igdbSearch, type IgdbLists } from "../lib/igdb";
import { rawgCred, rawgLists, rawgSearch } from "../lib/rawg";
import { sgdbCover, sgdbCoverByTitle } from "../lib/sgdb";
import { findSteamApp, steamFeatured, steamSearch, type Capsule, type Featured } from "../lib/steam";
import { useSteamAssets } from "../lib/steamAssets";
import { useSettings } from "../settings";

interface Item {
  key: string;
  title: string;
  urls: string[];
  chip?: string;
  open: () => void;
}

const normTitle = (s: string) =>
  tidy(s)
    .toLowerCase()
    .replace(/\b(enhanced|legacy|special|definitive|remastered|ultimate|deluxe|goty|game of the year|edition)\b/g, "")
    .replace(/[^a-z0-9]+/g, "");

export default function Catalogue({
  openGame,
  openApp,
  openIgdb,
  openRawg,
  onSetup,
}: {
  openGame: (id: string) => void;
  openApp: (id: number) => void;
  openIgdb: (id: number) => void;
  openRawg: (id: number) => void;
  onSetup: () => void;
}) {
  const { settings } = useSettings();
  const { games, artFor, steamIdFor, artTick } = useLibrary();
  const igdb = igdbCreds(settings);
  const rawg = rawgCred(settings);
  const multi = true;
  const sgdbKey = settings.sgdbKey.trim();

  const [lists, setLists] = useState<IgdbLists | null>(null);
  const [steam, setSteam] = useState<Featured | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [q, setQ] = useState("");
  const [igdbHits, setIgdbHits] = useState<
    { key: string; title: string; fallback?: string | null; open: () => void }[]
  >([]);
  const [steamHits, setSteamHits] = useState<Capsule[]>([]);
  const [covers, setCovers] = useState<Record<number, string>>({});
  const [titleCovers, setTitleCovers] = useState<Record<string, string>>({});
  const [resolvedSteam, setResolvedSteam] = useState<Record<string, number>>({});
  const asked = useRef<Set<number>>(new Set());
  const askedTitle = useRef<Set<string>>(new Set());
  const askedSteam = useRef<Set<string>>(new Set());

  // Reset fetched covers whenever user hits Refresh artwork in Settings.
  useEffect(() => {
    asked.current.clear();
    askedTitle.current.clear();
    askedSteam.current.clear();
    setCovers({});
    setTitleCovers({});
    setResolvedSteam({});
  }, [artTick, sgdbKey]);

  // Quick lookup: match Catalogue titles against games already in the user's Library.
  const libraryByTitle = useMemo(() => {
    const map = new Map<string, (typeof games)[number]>();
    for (const g of games) {
      if (g.source === "demo") continue;
      const k = normTitle(g.title);
      if (!k) continue;
      const existing = map.get(k);
      if (!existing || (!existing.installed && g.installed)) {
        map.set(k, g);
      }
    }
    return map;
  }, [games]);

  const libraryBySteamId = useMemo(() => {
    const map = new Map<number, (typeof games)[number]>();
    for (const g of games) {
      const id = steamIdFor(g);
      if (id) map.set(id, g);
    }
    return map;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [games]);

  // Browse lists: IGDB (personal keys or built-in proxy), fallback to RAWG / Steam.
  useEffect(() => {
    let off = false;
    setError(null);
    setLists(null);
    igdbLists(igdb)
      .then((l) => !off && setLists(l))
      .catch(() =>
        rawgLists(rawg)
          .then((l) => !off && setLists(l))
          .catch(() =>
            steamFeatured()
              .then((f) => !off && setSteam(f))
              .catch((e) => !off && setError(String(e instanceof Error ? e.message : e)))
          )
      );
    return () => {
      off = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [settings.igdbClientId, settings.igdbClientSecret, settings.rawgKey]);

  // Search as you type, after a short pause.
  useEffect(() => {
    const term = q.trim();
    if (term.length < 2) {
      setIgdbHits([]);
      setSteamHits([]);
      return;
    }
    const t = window.setTimeout(() => {
      igdbSearch(igdb, term)
        .then((r) =>
          setIgdbHits(
            r.map((c) => ({
              key: `igdb-${c.id}`,
              title: c.name,
              fallback: c.cover,
              open: () => openIgdb(c.id),
            }))
          )
        )
        .catch(() =>
          rawgSearch(rawg, term)
            .then((r) =>
              setIgdbHits(
                r.map((c) => ({
                  key: `rawg-${c.id}`,
                  title: c.name,
                  fallback: c.cover,
                  open: () => openRawg(c.id),
                }))
              )
            )
            .catch(() => steamSearch(term).then(setSteamHits).catch(() => setSteamHits([])))
        );
    }, 400);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q, settings.igdbClientId, settings.igdbClientSecret, settings.rawgKey]);

  // Steam mode: portrait covers for what is on screen (official addresses, then SteamGridDB).
  const steamRails: [string, Capsule[]][] = [
    ["New & Popular", steam?.newPopular ?? []],
    ["Top Sellers", steam?.topSellers ?? []],
    ["On Sale", steam?.onSale ?? []],
    ["Popular Upcoming", steam?.upcoming ?? []],
  ];
  const visible = useMemo(() => {
    const all = [...steamRails.flatMap(([, items]) => items), ...steamHits];
    return all.filter((c, i) => all.findIndex((x) => x.id === c.id) === i);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [steam, steamHits]);

  // Multi-store mode (RAWG / IGDB): collect visible cards so we can resolve crisp 2:3 portrait covers.
  const multiCards = useMemo(() => {
    if (!multi) return [];
    const all = [
      ...(lists?.newPopular ?? []).map((c) => ({ key: `${igdb ? "igdb" : "rawg"}-${c.id}`, title: c.name })),
      ...(lists?.topRated ?? []).map((c) => ({ key: `${igdb ? "igdb" : "rawg"}-${c.id}`, title: c.name })),
      ...(lists?.popular ?? []).map((c) => ({ key: `${igdb ? "igdb" : "rawg"}-${c.id}`, title: c.name })),
      ...(lists?.upcoming ?? []).map((c) => ({ key: `${igdb ? "igdb" : "rawg"}-${c.id}`, title: c.name })),
      ...igdbHits.map((h) => ({ key: h.key, title: h.title })),
    ];
    return all.filter((c, i) => all.findIndex((x) => x.key === c.key) === i);
  }, [multi, lists, igdb, igdbHits]);

  // Zero-key portrait covers: resolve Steam app ids for multi-store PC games (cached permanently).
  useEffect(() => {
    if (!multi || multiCards.length === 0) return;
    let off = false;
    (async () => {
      for (const c of multiCards) {
        if (off) return;
        if (libraryByTitle.has(normTitle(c.title))) continue;
        if (askedSteam.current.has(c.key)) continue;
        askedSteam.current.add(c.key);
        try {
          const id = await findSteamApp(c.title);
          if (id && !off) setResolvedSteam((m) => ({ ...m, [c.key]: id }));
        } catch {
          /* offline or not on Steam */
        }
        await new Promise((r) => window.setTimeout(r, 120));
      }
    })();
    return () => {
      off = true;
    };
  }, [multi, multiCards, artTick, libraryByTitle]);

  const assetIds = useMemo(() => {
    const ids = multi ? Object.values(resolvedSteam) : visible.map((c) => c.id);
    return ids.filter((id, i) => id > 0 && ids.indexOf(id) === i);
  }, [multi, resolvedSteam, visible]);
  const sassets = useSteamAssets(assetIds);

  useEffect(() => {
    if (multi || !sgdbKey || visible.length === 0) return;
    let off = false;
    (async () => {
      for (const c of visible) {
        if (off) return;
        if (asked.current.has(c.id)) continue;
        asked.current.add(c.id);
        try {
          const url = await sgdbCover(sgdbKey, c.id, c.name);
          if (url && !off) setCovers((m) => ({ ...m, [c.id]: url }));
        } catch {
          /* keep Steam artwork */
        }
        await new Promise((r) => window.setTimeout(r, 200));
      }
    })();
    return () => {
      off = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible, sgdbKey, artTick, settings.igdbClientId, settings.rawgKey]);

  useEffect(() => {
    if (!multi || multiCards.length === 0) return;
    let off = false;
    (async () => {
      for (const c of multiCards) {
        if (off) return;
        if (libraryByTitle.has(normTitle(c.title))) continue;
        if (askedTitle.current.has(c.key)) continue;
        askedTitle.current.add(c.key);
        try {
          const url = await sgdbCoverByTitle(sgdbKey, c.key, c.title, resolvedSteam[c.key]);
          if (url && !off) setTitleCovers((m) => ({ ...m, [c.key]: url }));
        } catch {
          /* keep Steam/RAWG fallback image */
        }
        await new Promise((r) => window.setTimeout(r, 180));
      }
    })();
    return () => {
      off = true;
    };
  }, [multi, multiCards, sgdbKey, artTick, libraryByTitle, resolvedSteam]);

  const chipFor = (g?: (typeof games)[number]) =>
    g ? (g.source === "local" ? "Local" : SOURCE_LABEL[g.source] ?? g.source) : undefined;

  const steamItem = (c: Capsule): Item => {
    const owned = libraryBySteamId.get(c.id) ?? libraryByTitle.get(normTitle(c.name));
    const libUrls = owned ? artFor(owned).cover : [];
    return {
      key: `app-${c.id}`,
      title: c.name,
      chip: chipFor(owned),
      urls: [
        ...libUrls,
        ...(covers[c.id] ? [covers[c.id]] : []),
        ...(sassets[c.id]?.capsule ? [sassets[c.id].capsule as string] : []),
        ...coverUrls(c.id),
        c.header,
      ],
      open: () => (owned ? openGame(owned.id) : openApp(c.id)),
    };
  };

  const multiItem = (
    key: string,
    title: string,
    fallback: string | null | undefined,
    open: () => void
  ): Item => {
    const owned = libraryByTitle.get(normTitle(title));
    const libUrls = owned ? artFor(owned).cover : [];
    const sid = resolvedSteam[key];
    return {
      key,
      title,
      chip: chipFor(owned),
      urls: [
        ...libUrls,
        ...(titleCovers[key] ? [titleCovers[key]] : []),
        ...(sid && sassets[sid]?.capsule ? [sassets[sid].capsule as string] : []),
        ...(sid ? coverUrls(sid) : []),
        ...(fallback ? [fallback] : []),
      ],
      open: () => (owned ? openGame(owned.id) : open()),
    };
  };

  // A game appears in the first row that lists it, never twice.
  const seen = new Set<string>();
  const fresh = (items: Item[]) => items.filter((i) => !seen.has(i.key) && seen.add(i.key));

  const rails: [string, Item[]][] = multi
    ? ([
        ["New & Popular", lists?.newPopular],
        ["Top Rated", lists?.topRated],
        ["Popular", lists?.popular],
        ["Popular Upcoming", lists?.upcoming],
      ] as [string, IgdbLists["newPopular"] | undefined][]).map(([title, cards]) => [
        title,
        fresh(
          (cards ?? []).map((c) =>
            multiItem(
              `${igdb ? "igdb" : "rawg"}-${c.id}`,
              c.name,
              c.cover,
              () => (igdb ? openIgdb(c.id) : openRawg(c.id))
            )
          )
        ),
      ])
    : steamRails.map(([title, items]) => [title, fresh(items.map(steamItem))]);

  const searching = q.trim().length >= 2;
  const hits: Item[] = multi
    ? igdbHits.map((h) => multiItem(h.key, h.title, h.fallback, h.open))
    : steamHits.map(steamItem);

  return (
    <div className="page-pad catalogue">
      <div className="lib-head">
        <div>
          <h1>Catalogue</h1>
          <p className="hint">{multi ? "Games from every store" : "Popular games on Steam"}</p>
        </div>
        <input
          className="glass field wide"
          placeholder={multi ? "Search every store" : "Search the Steam store"}
          aria-label="Search games"
          spellCheck={false}
          autoComplete="off"
          value={q}
          onChange={(e) => setQ(e.target.value)}
        />
      </div>

      {!multi && (
        <div className="glass empty setup-card">
          <h2>See games from every store</h2>
          <p>
            Connect RAWG (instant free key, no Twitch needed) or IGDB to browse and search games from Steam, Epic, GOG,
            and more, not just Steam.
          </p>
          <button className="glass pill" onClick={onSetup}>Open Integrations</button>
        </div>
      )}

      {error && <p className="error" role="alert">{error}</p>}

      {searching ? (
        <>
          <h2 className="rail-title">Results</h2>
          <div className="lib-grid">
            {hits.map((i) => (
              <Poster key={i.key} title={i.title} urls={i.urls} chip={i.chip} onClick={i.open} />
            ))}
          </div>
          {hits.length === 0 && <p className="hint">No matches yet.</p>}
        </>
      ) : (
        rails.map(([title, items]) =>
          items.length > 0 ? (
            <Rail key={title} title={title} className="rail" variant="page">
              {items.map((i) => (
                <Poster key={i.key} title={i.title} urls={i.urls} chip={i.chip} onClick={i.open} />
              ))}
            </Rail>
          ) : null
        )
      )}
    </div>
  );
}
