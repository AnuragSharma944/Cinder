import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { googleStatus } from "./lib/google";
import {
  socialOverview,
  socialSyncShowcase,
  type ShowcaseGame,
  type SocialOverview,
} from "./lib/social";
import { useLibrary } from "./library";
import { useProfile } from "./profile";
import { tidy } from "./lib/format";

interface Ctx {
  signedIn: boolean;
  overview: SocialOverview | null;
  loading: boolean;
  error: string | null;
  drawerOpen: boolean;
  setDrawerOpen: (v: boolean) => void;
  usernameModalOpen: boolean;
  setUsernameModalOpen: (v: boolean) => void;
  pendingCount: number;
  refresh: (promptIfUnlocked?: boolean) => Promise<void>;
  syncNow: (nowPlaying?: string | null) => Promise<void>;
}

const SocialContext = createContext<Ctx | null>(null);
const PROMPTED_KEY = "cinder.usernamePrompted.v1";

export function SocialProvider({ children }: { children: ReactNode }) {
  const { games, artFor } = useLibrary();
  const { profile, avatarUrl, bannerUrl } = useProfile();

  const [signedIn, setSignedIn] = useState(false);
  const [overview, setOverview] = useState<SocialOverview | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [usernameModalOpen, setUsernameModalOpen] = useState(false);
  const syncedRef = useRef("");
  const uidRef = useRef<string | null>(null);

  const refresh = useCallback(async (promptIfUnlocked = false) => {
    setLoading(true);
    setError(null);
    try {
      const gs = await googleStatus();
      setSignedIn(gs.signedIn);
      if (!gs.signedIn) {
        uidRef.current = null;
        syncedRef.current = "";
        setUsernameModalOpen(false);
        setOverview(null);
        return;
      }
      const ov = await socialOverview();
      if (uidRef.current !== ov.me.uid) {
        uidRef.current = ov.me.uid;
        syncedRef.current = "";
      }
      setOverview(ov);
      if (promptIfUnlocked && !ov.me.usernameLocked) {
        try {
          const already = sessionStorage.getItem(PROMPTED_KEY) === ov.me.uid;
          if (!already) {
            sessionStorage.setItem(PROMPTED_KEY, ov.me.uid);
            setUsernameModalOpen(true);
          }
        } catch {
          setUsernameModalOpen(true);
        }
      }
    } catch (e) {
      setError(String(e instanceof Error ? e.message : e));
    } finally {
      setLoading(false);
    }
  }, []);

  const syncNow = useCallback(
    async (nowPlaying: string | null = null) => {
      if (!signedIn) return;
      const favs: ShowcaseGame[] = games
        .filter((g) => g.favorite)
        .slice(0, 6)
        .map((g) => {
          const cover = artFor(g).cover.find((u) => u.startsWith("https://")) ?? null;
          return { title: tidy(g.title), playtimeSecs: g.playtimeSecs, cover };
        });
      const tops: ShowcaseGame[] = [...games]
        .filter((g) => g.playtimeSecs > 0)
        .sort((a, b) => b.playtimeSecs - a.playtimeSecs)
        .slice(0, 6)
        .map((g) => {
          const cover = artFor(g).cover.find((u) => u.startsWith("https://")) ?? null;
          return { title: tidy(g.title), playtimeSecs: g.playtimeSecs, cover };
        });
      const totalPlaytimeSecs = games.reduce((s, g) => s + g.playtimeSecs, 0);
      try {
        await socialSyncShowcase({
          nowPlaying: nowPlaying ? tidy(nowPlaying) : null,
          favoriteGames: favs,
          topGames: tops,
          totalPlaytimeSecs,
          gamesCount: games.length,
          installedCount: games.filter((g) => g.installed).length,
          favoritesCount: games.filter((g) => g.favorite).length,
        });
      } catch {
        /* non-fatal background sync */
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [signedIn, games, profile.displayName, profile.bio, profile.accentColor, avatarUrl, bannerUrl]
  );

  // Initial check on app start.
  useEffect(() => {
    void refresh(false);
  }, [refresh]);

  // Quietly push updated showcase when profile/library changes (once signed in & loaded).
  useEffect(() => {
    if (!signedIn || !overview || overview.me.uid !== uidRef.current) return;
    const total = games.reduce((s, g) => s + g.playtimeSecs, 0);
    const favIds = games.filter((g) => g.favorite).map((g) => g.id).sort().join(",");
    const sig = `${overview.me.uid}|${profile.displayName}|${profile.bio}|${profile.accentColor}|${games.length}|${total}|${favIds}|${avatarUrl ? 1 : 0}|${bannerUrl ? 1 : 0}`;
    if (syncedRef.current === sig) return;
    const t = window.setTimeout(() => {
      syncedRef.current = sig;
      void syncNow(null);
    }, 1500);
    return () => window.clearTimeout(t);
  }, [signedIn, overview, games, profile, avatarUrl, bannerUrl, syncNow]);

  const pendingCount = overview?.incoming.length ?? 0;

  return (
    <SocialContext.Provider
      value={{
        signedIn,
        overview,
        loading,
        error,
        drawerOpen,
        setDrawerOpen,
        usernameModalOpen,
        setUsernameModalOpen,
        pendingCount,
        refresh,
        syncNow,
      }}
    >
      {children}
    </SocialContext.Provider>
  );
}

export function useSocial(): Ctx {
  const ctx = useContext(SocialContext);
  if (!ctx) throw new Error("useSocial must be used inside SocialProvider");
  return ctx;
}
