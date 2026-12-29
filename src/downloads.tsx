import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  downloadsAddUri,
  downloadsClearCompleted,
  downloadsList,
  downloadsPause,
  downloadsPickDir,
  downloadsPickTorrent,
  downloadsRemove,
  downloadsResume,
  downloadsSetSeed,
  downloadsStatus,
  type DownloadItem,
  type DownloadsStatus,
} from "./lib/downloads";
import { sgdbAssets } from "./lib/sgdb";
import { findSteamApp } from "./lib/steam";
import { loadSteamAssets } from "./lib/steamAssets";
import { useNotifications } from "./notifications";
import { useSettings } from "./settings";
import { useSocial } from "./social";

const artCache = new Map<string, string | null>();

export function cleanDisplayTitle(raw: string): string {
  return raw
    .replace(/\.(zip|7z|rar|tar|gz|xz|iso|exe|msi|bin|torrent)$/i, "")
    .replace(/\[[^\]]*\]|\([^)]*\)/g, " ")
    .replace(/[._]+/g, " ")
    .replace(/\s*[-–—]+\s*/g, " - ")
    .replace(/\b(v\d+(\.\d+)*|win64|x64|amd64|setup|portable)\b/gi, " ")
    .replace(/\s+/g, " ")
    .replace(/\s*-\s*$/g, "")
    .trim();
}

export function isPlaceholderName(name: string): boolean {
  const n = name.toLowerCase();
  return n.startsWith("fetching torrent metadata") || n === "queued download";
}

function searchVariants(cleaned: string): string[] {
  const base = cleaned.replace(/\s*[-–—]+\s*/g, " ").replace(/\s+/g, " ").trim();
  const expanded = base
    .replace(/\bMW\s*(\d+)\b/gi, "Modern Warfare $1")
    .replace(/\bMW\b/gi, "Modern Warfare")
    .replace(/\bBO\s*(\d+)\b/gi, "Black Ops $1")
    .replace(/\bCOD\b/gi, "Call of Duty")
    .replace(/\bGTA\b/gi, "Grand Theft Auto")
    .replace(/\bRDR\b/gi, "Red Dead Redemption")
    .replace(/\bAC\b/gi, "Assassin's Creed")
    .replace(/\bRE\s*(\d+)\b/gi, "Resident Evil $1")
    .replace(/\bMK\s*(\d+)\b/gi, "Mortal Kombat $1")
    .replace(/\bFH\s*(\d+)\b/gi, "Forza Horizon $1")
    .replace(/\bNFS\b/gi, "Need for Speed")
    .replace(/\s+/g, " ")
    .trim();
  const variants = [expanded, base];
  return variants.filter((v, i) => v.length >= 3 && variants.indexOf(v) === i);
}

async function resolveArtwork(sgdbKey: string, cleaned: string): Promise<string | null> {
  const variants = searchVariants(cleaned);
  for (const term of variants) {
    try {
      const a = await sgdbAssets(sgdbKey, `dlart:${term.toLowerCase()}`, term);
      const best = a.icon ?? a.grid ?? a.hero ?? null;
      if (best) return best;
    } catch {
      /* try next fallback */
    }
  }
  for (const term of variants) {
    try {
      const appId = await findSteamApp(term);
      if (appId) {
        const map = await loadSteamAssets([appId]);
        const sa = map[appId];
        const best = sa?.capsule ?? sa?.header ?? sa?.hero ?? null;
        if (best) return best;
        return `https://cdn.cloudflare.steamstatic.com/steam/apps/${appId}/library_600x900.jpg`;
      }
    } catch {
      /* ignore */
    }
  }
  return null;
}

interface Ctx {
  status: DownloadsStatus | null;
  items: DownloadItem[];
  thumbs: Record<string, string | null>;
  busy: string | null;
  error: string | null;
  notice: string | null;
  clearMessages: () => void;
  refresh: () => Promise<void>;
  addUri: (raw: string) => Promise<boolean>;
  pickTorrent: () => Promise<void>;
  pickDir: () => Promise<void>;
  toggleSeed: () => Promise<void>;
  pause: (gid: string) => Promise<void>;
  resume: (gid: string) => Promise<void>;
  remove: (gid: string) => Promise<void>;
  clearCompleted: () => Promise<void>;
}

const DownloadsContext = createContext<Ctx | null>(null);

export function DownloadsProvider({ children }: { children: ReactNode }) {
  const { settings } = useSettings();
  const { push } = useNotifications();
  const { overview } = useSocial();

  const [status, setStatus] = useState<DownloadsStatus | null>(null);
  const [items, setItems] = useState<DownloadItem[]>([]);
  const [thumbs, setThumbs] = useState<Record<string, string | null>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const requestedArt = useRef<Set<string>>(new Set());
  const prevStatusRef = useRef<Map<string, string>>(new Map());
  const hadLoadedOnce = useRef(false);

  const refresh = useCallback(async () => {
    try {
      const [st, list] = await Promise.all([downloadsStatus(), downloadsList()]);
      setStatus(st);
      setItems(list);

      // Clear stale "fetching metadata" notice once a real active download is visible.
      setNotice((cur) => {
        if (
          cur &&
          cur.toLowerCase().includes("fetching metadata") &&
          list.some((x) => !isPlaceholderName(x.name))
        ) {
          return null;
        }
        return cur;
      });

      // Fire notifications on completion or errors (even while user is on Home/Library/Friends).
      if (hadLoadedOnce.current) {
        for (const item of list) {
          if (isPlaceholderName(item.name)) continue;
          const prev = prevStatusRef.current.get(item.gid);
          if (prev && prev !== "complete" && item.status === "complete") {
            push({
              kind: "download_done",
              title: "Download complete",
              body: cleanDisplayTitle(item.name) || item.name,
              dedupeKey: `dl-done:${item.gid}`,
              openPath: item.targetPath ?? item.saveDir,
              openSelect: Boolean(item.targetPath),
            });
          } else if (prev && prev !== "error" && item.status === "error") {
            push({
              kind: "download_error",
              title: "Download failed",
              body: item.errorMessage ?? (cleanDisplayTitle(item.name) || item.name),
              dedupeKey: `dl-err:${item.gid}`,
            });
          }
        }
      }
      const nextMap = new Map<string, string>();
      for (const item of list) nextMap.set(item.gid, item.status);
      prevStatusRef.current = nextMap;
      hadLoadedOnce.current = true;
    } catch (e) {
      setError(String(e instanceof Error ? e.message : e));
    }
  }, [push]);

  // Initial load on app start so Downloads stays alive across all route changes.
  useEffect(() => {
    void refresh();
  }, [refresh]);

  // Continuous background polling (fast when downloading, relaxed when idle).
  useEffect(() => {
    const hasLive = items.some((x) => x.status === "active" || x.status === "waiting");
    const delay = hasLive ? 1000 : status?.running ? 2500 : 8000;
    const t = window.setInterval(() => {
      void refresh();
    }, delay);
    return () => window.clearInterval(t);
  }, [items, status?.running, refresh]);

  // Surface incoming friend requests in the Notifications menu automatically.
  useEffect(() => {
    if (!overview?.incoming?.length) return;
    for (const req of overview.incoming) {
      push({
        kind: "friend_request",
        title: "New friend request",
        body: `${req.displayName} (@${req.username}) wants to connect`,
        dedupeKey: `freq:${req.uid}`,
      });
    }
  }, [overview?.incoming, push]);

  // Opportunistically fetch artwork once metadata resolves, cached across all page switches.
  useEffect(() => {
    let off = false;
    const key = settings.sgdbKey.trim();
    for (const item of items) {
      if (isPlaceholderName(item.name)) continue;
      const cleaned = cleanDisplayTitle(item.name);
      if (cleaned.length < 3) continue;
      if (artCache.has(cleaned)) {
        const cached = artCache.get(cleaned) ?? null;
        if (thumbs[item.gid] !== cached) {
          setThumbs((prev) => ({ ...prev, [item.gid]: cached }));
        }
        continue;
      }
      if (requestedArt.current.has(cleaned)) continue;
      requestedArt.current.add(cleaned);
      resolveArtwork(key, cleaned)
        .then((best) => {
          artCache.set(cleaned, best);
          if (!off) {
            setThumbs((prev) => ({ ...prev, [item.gid]: best }));
          }
        })
        .catch(() => {
          artCache.set(cleaned, null);
        });
    }
    return () => {
      off = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [items, settings.sgdbKey]);

  const addUri = useCallback(
    async (raw: string): Promise<boolean> => {
      const trimmed = raw.trim();
      if (!trimmed) return false;
      setBusy("add");
      setError(null);
      setNotice(null);
      try {
        await downloadsAddUri(trimmed);
        setNotice(
          trimmed.toLowerCase().startsWith("magnet:")
            ? "Magnet link added. Fetching metadata from peers…"
            : "Download added to queue."
        );
        await refresh();
        return true;
      } catch (err) {
        setError(String(err instanceof Error ? err.message : err));
        return false;
      } finally {
        setBusy(null);
      }
    },
    [refresh]
  );

  const pickTorrent = useCallback(async () => {
    setBusy("torrent");
    setError(null);
    setNotice(null);
    try {
      const gid = await downloadsPickTorrent();
      if (gid) {
        setNotice("Torrent added to queue.");
        await refresh();
      }
    } catch (err) {
      setError(String(err instanceof Error ? err.message : err));
    } finally {
      setBusy(null);
    }
  }, [refresh]);

  const pickDir = useCallback(async () => {
    setError(null);
    try {
      const dir = await downloadsPickDir();
      if (dir) {
        setNotice(`Downloads folder updated to ${dir}`);
        await refresh();
      }
    } catch (err) {
      setError(String(err instanceof Error ? err.message : err));
    }
  }, [refresh]);

  const toggleSeed = useCallback(async () => {
    if (!status) return;
    setError(null);
    try {
      const next = await downloadsSetSeed(!status.seedAfterDone);
      setStatus((prev) => (prev ? { ...prev, seedAfterDone: next } : prev));
    } catch (err) {
      setError(String(err instanceof Error ? err.message : err));
    }
  }, [status]);

  const runAction = useCallback(
    async (key: string, fn: () => Promise<void>) => {
      setBusy(key);
      setError(null);
      try {
        await fn();
        await refresh();
      } catch (err) {
        setError(String(err instanceof Error ? err.message : err));
      } finally {
        setBusy(null);
      }
    },
    [refresh]
  );

  return (
    <DownloadsContext.Provider
      value={{
        status,
        items,
        thumbs,
        busy,
        error,
        notice,
        clearMessages: () => {
          setError(null);
          setNotice(null);
        },
        refresh,
        addUri,
        pickTorrent,
        pickDir,
        toggleSeed,
        pause: (gid) => runAction(`p:${gid}`, () => downloadsPause(gid)),
        resume: (gid) => runAction(`r:${gid}`, () => downloadsResume(gid)),
        remove: (gid) => runAction(`x:${gid}`, () => downloadsRemove(gid)),
        clearCompleted: () => runAction("clear", downloadsClearCompleted),
      }}
    >
      {children}
    </DownloadsContext.Provider>
  );
}

export function useDownloads(): Ctx {
  const ctx = useContext(DownloadsContext);
  if (!ctx) throw new Error("useDownloads must be used inside DownloadsProvider");
  return ctx;
}
