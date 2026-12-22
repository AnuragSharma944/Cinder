import { useEffect, useMemo, useRef, useState } from "react";
import Poster from "../components/Poster";
import Rail from "../components/Rail";
import { coverUrls } from "../lib/art";
import { igdbKeys, igdbLists, igdbSearch, type IgdbLists } from "../lib/igdb";
import { sgdbCover } from "../lib/sgdb";
import { steamFeatured, steamSearch, type Capsule, type Featured } from "../lib/steam";
import { useSteamAssets } from "../lib/steamAssets";
import { useSettings } from "../settings";

interface Item {
  key: string;
  title: string;
  urls: string[];
  open: () => void;
}

export default function Catalogue({
  openApp,
  openIgdb,
  onSetup,
}: {
  openApp: (id: number) => void;
  openIgdb: (id: number) => void;
  onSetup: () => void;
}) {
  const { settings } = useSettings();
  const igdb = igdbKeys(settings);
  const sgdbKey = settings.sgdbKey.trim();

  const [lists, setLists] = useState<IgdbLists | null>(null);
  const [steam, setSteam] = useState<Featured | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [q, setQ] = useState("");
  const [igdbHits, setIgdbHits] = useState<Item[]>([]);
  const [steamHits, setSteamHits] = useState<Capsule[]>([]);
  const [covers, setCovers] = useState<Record<number, string>>({});
  const asked = useRef<Set<number>>(new Set());

  // Browse lists: IGDB (games from every store) when connected, otherwise Steam's own.
  useEffect(() => {
    let off = false;
    setError(null);
    if (igdb) {
      igdbLists(igdb)
        .then((l) => !off && setLists(l))
        .catch((e) => !off && setError(String(e instanceof Error ? e.message : e)));
    } else {
      steamFeatured()
        .then((f) => !off && setSteam(f))
        .catch((e) => !off && setError(String(e instanceof Error ? e.message : e)));
    }
    return () => {
      off = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [settings.igdbClientId, settings.igdbClientSecret]);

  // Search as you type, after a short pause.
  useEffect(() => {
    const term = q.trim();
    if (term.length < 2) {
      setIgdbHits([]);
      setSteamHits([]);
      return;
    }
    const t = window.setTimeout(() => {
      if (igdb) {
        igdbSearch(igdb, term)
          .then((r) =>
            setIgdbHits(
              r.map((c) => ({
                key: `igdb-${c.id}`,
                title: c.name,
                urls: c.cover ? [c.cover] : [],
                open: () => openIgdb(c.id),
              }))
            )
          )
          .catch(() => setIgdbHits([]));
      } else {
        steamSearch(term).then(setSteamHits).catch(() => setSteamHits([]));
      }
    }, 400);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q, settings.igdbClientId, settings.igdbClientSecret]);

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
  const sassets = useSteamAssets(igdb ? [] : visible.map((c) => c.id));

  useEffect(() => {
    if (igdb || !sgdbKey || visible.length === 0) return;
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
  }, [visible, sgdbKey, settings.igdbClientId]);

  const steamItem = (c: Capsule): Item => ({
    key: `app-${c.id}`,
    title: c.name,
    urls: [
      ...(covers[c.id] ? [covers[c.id]] : []),
      ...(sassets[c.id]?.capsule ? [sassets[c.id].capsule as string] : []),
      ...coverUrls(c.id),
      c.header,
    ],
    open: () => openApp(c.id),
  });

  // A game appears in the first row that lists it, never twice.
  const seen = new Set<string>();
  const fresh = (items: Item[]) => items.filter((i) => !seen.has(i.key) && seen.add(i.key));

  const rails: [string, Item[]][] = igdb
    ? ([
        ["New & Popular", lists?.newPopular],
        ["Top Rated", lists?.topRated],
        ["Popular", lists?.popular],
        ["Popular Upcoming", lists?.upcoming],
      ] as [string, IgdbLists["newPopular"] | undefined][]).map(([title, cards]) => [
        title,
        fresh(
          (cards ?? []).map((c) => ({
            key: `igdb-${c.id}`,
            title: c.name,
            urls: c.cover ? [c.cover] : [],
            open: () => openIgdb(c.id),
          }))
        ),
      ])
    : steamRails.map(([title, items]) => [title, fresh(items.map(steamItem))]);

  const searching = q.trim().length >= 2;
  const hits: Item[] = igdb ? igdbHits : steamHits.map(steamItem);

  return (
    <div className="page-pad catalogue">
      <div className="lib-head">
        <div>
          <h1>Catalogue</h1>
          <p className="hint">{igdb ? "Games from every store" : "Popular games on Steam"}</p>
        </div>
        <input
          className="glass field wide"
          placeholder={igdb ? "Search every store" : "Search the Steam store"}
          aria-label="Search games"
          value={q}
          onChange={(e) => setQ(e.target.value)}
        />
      </div>

      {!igdb && (
        <div className="glass empty setup-card">
          <h2>See games from every store</h2>
          <p>
            Connect IGDB (free) to browse and search games from Steam, Epic, GOG, and more, not just Steam.
          </p>
          <button className="glass pill" onClick={onSetup}>Connect IGDB</button>
        </div>
      )}

      {error && <p className="error" role="alert">{error}</p>}

      {searching ? (
        <>
          <h2 className="rail-title">Results</h2>
          <div className="lib-grid">
            {hits.map((i) => (
              <Poster key={i.key} title={i.title} urls={i.urls} onClick={i.open} />
            ))}
          </div>
          {hits.length === 0 && <p className="hint">No matches yet.</p>}
        </>
      ) : (
        rails.map(([title, items]) =>
          items.length > 0 ? (
            <Rail key={title} title={title} className="rail" variant="page">
              {items.map((i) => (
                <Poster key={i.key} title={i.title} urls={i.urls} onClick={i.open} />
              ))}
            </Rail>
          ) : null
        )
      )}

      {igdb && <p className="hint credit">Game data from IGDB.com</p>}
    </div>
  );
}
