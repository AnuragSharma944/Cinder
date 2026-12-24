import { useEffect, useState } from "react";
import Poster from "../components/Poster";
import Rail from "../components/Rail";
import { useLibrary } from "../library";
import { coverUrls } from "../lib/art";
import { SOURCE_LABEL, tidy } from "../lib/format";
import { igdbCreds, igdbLists, igdbSearch, type IgdbLists } from "../lib/igdb";
import { rawgCred, rawgLists, rawgSearch } from "../lib/rawg";
import { steamFeatured, steamSearch, type Featured } from "../lib/steam";
import { useSettings } from "../settings";

interface StoreItem {
  key: string;
  title: string;
  urls: string[];
  chip?: string;
  open: () => void;
}

let cachedDiscover: IgdbLists | null = null;

export default function SearchPage({
  query,
  openGame,
  openApp,
  openIgdb,
  openRawg,
}: {
  query: string;
  openGame: (id: string) => void;
  openApp: (id: number) => void;
  openIgdb: (id: number) => void;
  openRawg: (id: number) => void;
}) {
  const { settings } = useSettings();
  const { games, artFor } = useLibrary();
  const [discover, setDiscover] = useState<IgdbLists | null>(cachedDiscover);
  const [steamFb, setSteamFb] = useState<Featured | null>(null);
  const [storeHits, setStoreHits] = useState<StoreItem[]>([]);
  const [loading, setLoading] = useState(false);

  const term = query.trim();

  // Load Trending Now & Recommended (cached 6h in SQLite + instant in memory).
  useEffect(() => {
    if (cachedDiscover) {
      setDiscover(cachedDiscover);
      return;
    }
    let off = false;
    const keys = igdbCreds(settings);
    const rKey = rawgCred(settings);
    igdbLists(keys)
      .then((l) => {
        cachedDiscover = l;
        if (!off) setDiscover(l);
      })
      .catch(() =>
        rawgLists(rKey)
          .then((l) => {
            cachedDiscover = l;
            if (!off) setDiscover(l);
          })
          .catch(() => steamFeatured().then((f) => !off && setSteamFb(f)).catch(() => {}))
      );
    return () => {
      off = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [settings.igdbClientId, settings.igdbClientSecret, settings.rawgKey]);

  useEffect(() => {
    if (term.length < 2) {
      setStoreHits([]);
      setLoading(false);
      return;
    }
    let off = false;
    setLoading(true);
    const keys = igdbCreds(settings);
    const rKey = rawgCred(settings);
    const t = window.setTimeout(() => {
      igdbSearch(keys, term)
        .then((r) => {
          if (off) return;
          setStoreHits(
            r.map((c) => ({
              key: `igdb-${c.id}`,
              title: c.name,
              urls: c.cover ? [c.cover] : [],
              open: () => openIgdb(c.id),
            }))
          );
        })
        .catch(() =>
          rawgSearch(rKey, term)
            .then((r) => {
              if (off) return;
              setStoreHits(
                r.map((c) => ({
                  key: `rawg-${c.id}`,
                  title: c.name,
                  urls: c.cover ? [c.cover] : [],
                  open: () => openRawg(c.id),
                }))
              );
            })
            .catch(() =>
              steamSearch(term)
                .then((r) => {
                  if (off) return;
                  setStoreHits(
                    r.map((c) => ({
                      key: `app-${c.id}`,
                      title: c.name,
                      urls: [...coverUrls(c.id), c.header],
                      open: () => openApp(c.id),
                    }))
                  );
                })
                .catch(() => !off && setStoreHits([]))
            )
        )
        .finally(() => !off && setLoading(false));
    }, 300);

    return () => {
      off = true;
      window.clearTimeout(t);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [term, settings.igdbClientId, settings.igdbClientSecret, settings.rawgKey]);

  const norm = (s: string) => tidy(s).toLowerCase().replace(/[^a-z0-9]+/g, "");
  const ownedByTitle = new Map(
    games.filter((g) => g.source !== "demo").map((g) => [norm(g.title), g])
  );
  const chipFor = (g?: (typeof games)[number]) =>
    g ? (g.source === "local" ? "Local" : SOURCE_LABEL[g.source] ?? g.source) : undefined;

  const toItem = (id: number, name: string, cover?: string | null, mode: "igdb" | "steam" = "igdb"): StoreItem => {
    const owned = ownedByTitle.get(norm(name));
    return {
      key: `${mode}-${id}`,
      title: name,
      chip: chipFor(owned),
      urls: owned ? artFor(owned).cover : cover ? [cover] : mode === "steam" ? coverUrls(id) : [],
      open: () => (owned ? openGame(owned.id) : mode === "igdb" ? openIgdb(id) : openApp(id)),
    };
  };

  const trendingItems: StoreItem[] = discover
    ? discover.newPopular.slice(0, 14).map((c) => toItem(c.id, c.name, c.cover, "igdb"))
    : (steamFb?.newPopular ?? []).slice(0, 14).map((c) => toItem(c.id, c.name, c.header, "steam"));

  const seenTrend = new Set(trendingItems.map((i) => i.key));
  const recommendedItems: StoreItem[] = (discover
    ? discover.topRated.slice(0, 16).map((c) => toItem(c.id, c.name, c.cover, "igdb"))
    : (steamFb?.topSellers ?? []).slice(0, 16).map((c) => toItem(c.id, c.name, c.header, "steam"))
  ).filter((i) => !seenTrend.has(i.key));

  const needle = term.toLowerCase();
  const libMatches = term
    ? games.filter((g) => tidy(g.title).toLowerCase().includes(needle))
    : [];
  const libTitles = new Set(libMatches.map((g) => tidy(g.title).toLowerCase()));
  const storeFiltered = storeHits.filter((s) => !libTitles.has(tidy(s.title).toLowerCase()));

  return (
    <div className="page-pad search-page">
      <div className="lib-head">
        <div>
          <h1>Search</h1>
          <p className="hint">
            {term.length < 2
              ? "Discover trending and recommended games, or type above to search"
              : loading
              ? `Searching for "${term}"...`
              : `${libMatches.length + storeFiltered.length} results for "${term}"`}
          </p>
        </div>
      </div>

      {term.length < 2 ? (
        <>
          {trendingItems.length > 0 && (
            <Rail title="Trending Now" className="rail" variant="page">
              {trendingItems.map((item) => (
                <Poster
                  key={item.key}
                  title={item.title}
                  urls={item.urls}
                  chip={item.chip}
                  onClick={item.open}
                />
              ))}
            </Rail>
          )}
          {recommendedItems.length > 0 && (
            <Rail title="Recommended" className="rail" variant="page">
              {recommendedItems.map((item) => (
                <Poster
                  key={item.key}
                  title={item.title}
                  urls={item.urls}
                  chip={item.chip}
                  onClick={item.open}
                />
              ))}
            </Rail>
          )}
        </>
      ) : (
        <>
          {libMatches.length > 0 && (
            <section>
              <h2 className="rail-title">In Your Library</h2>
              <div className="lib-grid">
                {libMatches.map((g) => (
                  <Poster
                    key={g.id}
                    title={g.title}
                    urls={artFor(g).cover}
                    chip={chipFor(g)}
                    favorite={g.favorite}
                    onClick={() => openGame(g.id)}
                  />
                ))}
              </div>
            </section>
          )}

          <section>
            <h2 className="rail-title">Catalogue Results</h2>
            {storeFiltered.length > 0 ? (
              <div className="lib-grid">
                {storeFiltered.map((item) => (
                  <Poster
                    key={item.key}
                    title={item.title}
                    urls={item.urls}
                    chip={item.chip}
                    onClick={item.open}
                  />
                ))}
              </div>
            ) : !loading ? (
              <p className="hint">No catalogue matches found for &ldquo;{term}&rdquo;.</p>
            ) : null}
          </section>
        </>
      )}
    </div>
  );
}
