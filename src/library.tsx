import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import * as api from "./lib/api";
import type { LibGame } from "./lib/api";
import { findSteamApp, steamLocalIcon } from "./lib/steam";
import { clearSteamAssetsCache, loadSteamAssets, type SteamAssets } from "./lib/steamAssets";
import { sgdbAssets, type SgdbAssets } from "./lib/sgdb";
import { capsuleUrls, coverUrls, headerUrls, heroUrls, logoUrls } from "./lib/art";
import { igdbArt as fetchIgdbArt, igdbCreds, type IgdbArt } from "./lib/igdb";
import { useSettings } from "./settings";

// Every image address worth trying for a game, best first. SteamGridDB (if you
// added a key) comes first, then Steam's own artwork.
export interface GameArt {
  cover: string[]; // portrait
  hero: string[]; // wide banner
  logo: string[];
  icon: string[]; // square
  wide: string[]; // wide card
}

interface Ctx {
  games: LibGame[];
  loading: boolean;
  error: string | null;
  rescan: () => Promise<void>;
  reload: () => Promise<void>;
  launch: (id: string) => Promise<void>;
  removeMissing: () => Promise<number>;
  igdbIdFor: (g: LibGame) => number | undefined;
  toggleFavorite: (id: string) => Promise<void>;
  removeGame: (id: string) => Promise<void>;
  addToLibrary: (source: "steam" | "igdb" | "rawg", sourceId: string, title: string) => Promise<LibGame | null>;
  steamIdFor: (g: LibGame) => number | undefined;
  artFor: (g: LibGame) => GameArt;
  artTick: number;
  refreshArt: (scope: "sgdb" | "igdb") => void;
}
const LibraryContext = createContext<Ctx | null>(null);

const one = (u?: string | null): string[] => (u ? [u] : []);

export function LibraryProvider({ children }: { children: ReactNode }) {
  const { settings } = useSettings();
  const [games, setGames] = useState<LibGame[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [steamIds, setSteamIds] = useState<Record<string, number>>({});
  const [sgdb, setSgdb] = useState<Record<string, SgdbAssets>>({});
  const [sassets, setSassets] = useState<Record<number, SteamAssets>>({});
  const [localIcons, setLocalIcons] = useState<Record<number, string>>({});
  const askedIcons = useRef<Set<number>>(new Set());
  const [igdb, setIgdb] = useState<Record<string, IgdbArt | null>>({});
  const askedIgdb = useRef<Set<string>>(new Set());
  const igdbSig = useRef("");
  const asked = useRef<Set<string>>(new Set());
  const askedKey = useRef("");
  const [sgdbTick, setSgdbTick] = useState(0);
  const [igdbTick, setIgdbTick] = useState(0);

  const refreshArt = useCallback((scope: "sgdb" | "igdb") => {
    if (scope === "sgdb") {
      clearSteamAssetsCache();
      asked.current.clear();
      askedIcons.current.clear();
      setSgdb({});
      setSassets({});
      setLocalIcons({});
      setSgdbTick((n) => n + 1);
    } else {
      askedIgdb.current.clear();
      setIgdb({});
      setIgdbTick((n) => n + 1);
    }
  }, []);

  const rescan = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setGames(await api.scanLibrary());
    } catch (e) {
      setError(String(e));
    } finally {
      setLoading(false);
    }
  }, []);

  const reload = useCallback(async () => {
    try {
      setGames(await api.getLibrary());
    } catch (e) {
      setError(String(e));
    }
  }, []);

  // On start: show what is saved; scan automatically the first time.
  useEffect(() => {
    (async () => {
      try {
        const saved = await api.getLibrary();
        if (saved.length > 0) {
          setGames(saved);
          setLoading(false);
        } else {
          await rescan();
        }
      } catch (e) {
        setError(String(e));
        setLoading(false);
      }
    })();
  }, [rescan]);

  const launch = useCallback(async (id: string) => {
    try {
      await api.launchGame(id);
      setGames(await api.getLibrary());
    } catch (e) {
      setError(String(e));
    }
  }, []);

  const toggleFavorite = useCallback(async (id: string) => {
    try {
      const fav = await api.toggleFavoriteApi(id);
      setGames((gs) => gs.map((g) => (g.id === id ? { ...g, favorite: fav } : g)));
    } catch (e) {
      setError(String(e));
    }
  }, []);

  const removeGame = useCallback(async (id: string) => {
    try {
      await api.removeGameApi(id);
      setGames(await api.getLibrary());
    } catch (e) {
      setError(String(e));
    }
  }, []);

  const addToLibrary = useCallback(
    async (source: "steam" | "igdb" | "rawg", sourceId: string, title: string): Promise<LibGame | null> => {
      try {
        const added = await api.addLibraryGame(source, sourceId, title);
        setGames(await api.getLibrary());
        return added;
      } catch (e) {
        setError(String(e));
        return null;
      }
    },
    []
  );

  // Epic, GOG, and local games have no Steam id, so look their Steam page up by
  // title (for details). Answers are saved, so this is quick after the first run.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      for (const g of games) {
        if (cancelled) return;
        if (g.source === "steam" || g.source === "demo") continue;
        try {
          const id = await findSteamApp(g.title);
          if (id) setSteamIds((m) => ({ ...m, [g.id]: id }));
        } catch {
          /* offline: try again next time */
        }
        await new Promise((r) => window.setTimeout(r, 250));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [games, sgdbTick]);

  // SteamGridDB: covers, heroes, logos, and icons (personal key or built-in proxy).
  useEffect(() => {
    const key = settings.sgdbKey.trim();
    if (askedKey.current !== key) {
      askedKey.current = key;
      asked.current.clear();
      setSgdb({});
    }
    let cancelled = false;
    (async () => {
      for (const g of games) {
        if (cancelled) return;
        if (g.source === "demo" || asked.current.has(g.id)) continue;
        asked.current.add(g.id);
        try {
          const steamId = g.source === "steam" ? Number(g.sourceId) || undefined : undefined;
          const a = await sgdbAssets(key, g.id, g.title, steamId);
          if (!cancelled) setSgdb((m) => ({ ...m, [g.id]: a }));
        } catch (e) {
          const msg = String(e instanceof Error ? e.message : e);
          if (msg.includes("rejected the API key")) {
            setError(msg);
            return;
          }
        }
        await new Promise((r) => window.setTimeout(r, 300));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [games, settings.sgdbKey, sgdbTick]);

  const removeMissing = useCallback(async (): Promise<number> => {
    try {
      const n = await api.removeUninstalledApi();
      setGames(await api.getLibrary());
      return n;
    } catch (e) {
      setError(String(e));
      return 0;
    }
  }, []);

  // IGDB: covers, artworks, and screenshots for games from any store (personal keys or built-in proxy).
  useEffect(() => {
    const keys = igdbCreds(settings);
    const sig = `${keys.id}:${keys.secret}`;
    if (igdbSig.current !== sig) {
      igdbSig.current = sig;
      askedIgdb.current.clear();
      setIgdb({});
    }
    let off = false;
    (async () => {
      for (const g of games) {
        if (off) return;
        if (g.source === "demo" || askedIgdb.current.has(g.id)) continue;
        askedIgdb.current.add(g.id);
        try {
          const a = await fetchIgdbArt(keys, g.id, g.title);
          if (!off) setIgdb((m) => ({ ...m, [g.id]: a }));
        } catch (e) {
          const msg = String(e instanceof Error ? e.message : e);
          if (msg.includes("rejected")) {
            setError(msg);
            return;
          }
        }
      }
    })();
    return () => {
      off = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [games, settings.igdbClientId, settings.igdbClientSecret, igdbTick]);

  // Steam's own (hashed) image addresses, so newer games get proper covers and heroes.
  useEffect(() => {
    const ids = games
      .map((g) => (g.source === "steam" ? Number(g.sourceId) || 0 : steamIds[g.id] ?? 0))
      .filter((n) => n > 0);
    if (ids.length === 0) return;
    let off = false;
    loadSteamAssets(ids).then((m) => {
      if (!off) setSassets(m);
    });
    return () => {
      off = true;
    };
  }, [games, steamIds, sgdbTick]);

  // The small icon the Steam app itself shows for each Steam game on this PC.
  useEffect(() => {
    let off = false;
    (async () => {
      for (const g of games) {
        if (off) return;
        if (g.source !== "steam") continue;
        const id = Number(g.sourceId);
        if (!id || askedIcons.current.has(id)) continue;
        askedIcons.current.add(id);
        try {
          const url = await steamLocalIcon(id);
          if (url && !off) setLocalIcons((m) => ({ ...m, [id]: url }));
        } catch {
          /* no local icon */
        }
      }
    })();
    return () => {
      off = true;
    };
  }, [games, sgdbTick]);

  const steamIdFor = (g: LibGame): number | undefined =>
    g.source === "steam" ? Number(g.sourceId) || undefined : steamIds[g.id];

  const igdbIdFor = (g: LibGame): number | undefined =>
    g.source === "igdb" ? Number(g.sourceId) || undefined : igdb[g.id]?.igdbId;

  const artFor = (g: LibGame): GameArt => {
    const s = sgdb[g.id];
    const ig = igdb[g.id];
    const id = steamIdFor(g);
    const sa = id ? sassets[id] : undefined;
    const local = id ? localIcons[id] : undefined;
    return {
      cover: [...one(s?.grid), ...one(sa?.capsule), ...(id ? coverUrls(id) : []), ...one(ig?.cover)],
      hero: [...one(s?.hero), ...one(sa?.hero), ...(id ? heroUrls(id) : []), ...one(ig?.hero)],
      logo: [...one(sa?.logo), ...(id ? logoUrls(id) : []), ...one(s?.logo)],
      // Official Steam-style icon first (SGDB HD match -> Steam's own 256x256 .ico), then covers.
      icon: [
        ...one(s?.icon),
        ...(local ? [local] : []),
        ...one(s?.grid),
        ...one(sa?.capsule),
        ...(id ? coverUrls(id) : []),
        ...one(ig?.cover),
      ],
      wide: [
        ...one(sa?.main),
        ...(id ? [...capsuleUrls(id), ...headerUrls(id)] : []),
        ...one(sa?.header),
        ...one(s?.hero),
        ...one(ig?.hero),
      ],
    };
  };

  return (
    <LibraryContext.Provider
      value={{
        games,
        loading,
        error,
        rescan,
        reload,
        launch,
        removeMissing,
        igdbIdFor,
        toggleFavorite,
        removeGame,
        addToLibrary,
        steamIdFor,
        artFor,
        artTick: sgdbTick,
        refreshArt,
      }}
    >
      {children}
    </LibraryContext.Provider>
  );
}

export function useLibrary(): Ctx {
  const ctx = useContext(LibraryContext);
  if (!ctx) throw new Error("useLibrary must be used inside LibraryProvider");
  return ctx;
}
