import { invoke } from "@tauri-apps/api/core";
import { inTauri } from "./window";
import { GAMES } from "../data/sample";

export interface LibGame {
  id: string;
  source: string; // "steam" | "epic" | "gog" | "demo"
  sourceId: string;
  title: string;
  installDir: string;
  exe: string;
  sizeBytes: number;
  lastPlayed: number; // unix seconds, 0 = never
  playtimeSecs: number;
  favorite: boolean;
  installed: boolean;
  addedAt: number;
  canonicalGameId?: string | null; // same id for the same game on any store
}

// In a plain browser (`npm run dev`) there is no backend, so show demo games.
const DEMO: LibGame[] = GAMES.map((g, i) => ({
  id: g.id,
  source: "demo",
  sourceId: g.id,
  title: g.title,
  installDir: "",
  exe: "",
  sizeBytes: (20 + i * 7) * 1024 ** 3,
  lastPlayed: i < 4 ? 1_700_000_000 - i * 86_400 : 0,
  playtimeSecs: i < 4 ? 3600 * (12 - i * 2) : 0,
  favorite: i === 1,
  installed: true,
  addedAt: 1_690_000_000 + i * 1000,
}));

export const getLibrary = (): Promise<LibGame[]> =>
  inTauri() ? invoke<LibGame[]>("get_library") : Promise.resolve(DEMO);
export const scanLibrary = (): Promise<LibGame[]> =>
  inTauri() ? invoke<LibGame[]>("scan_library") : Promise.resolve(DEMO);
export const launchGame = (id: string): Promise<void> =>
  inTauri() ? invoke<void>("launch_game", { id }) : Promise.resolve();
export const toggleFavoriteApi = (id: string): Promise<boolean> =>
  inTauri() ? invoke<boolean>("toggle_favorite", { id }) : Promise.resolve(true);

export const pickExecutable = (): Promise<string | null> =>
  inTauri() ? invoke<string | null>("pick_executable") : Promise.resolve(null);
export const addLocalGame = (title: string, exe: string, sgdbId?: number): Promise<LibGame> =>
  inTauri()
    ? invoke<LibGame>("add_local_game", { title, exe, sgdbId: sgdbId ?? null })
    : Promise.reject(new Error("Adding games works in the desktop app."));
export const removeGameApi = (id: string): Promise<void> =>
  inTauri() ? invoke<void>("remove_game", { id }) : Promise.resolve();

// ---------- Local profile (stored in the local database) ----------
export interface LocalProfile {
  id: string;
  username: string;
  displayName: string;
  bio: string;
  accentColor: string;
  avatarPath?: string | null;
  bannerPath?: string | null;
  useAvatarAsBanner: boolean;
  cloudUserId?: string | null;
  createdAt: number;
  updatedAt: number;
}

export const DEFAULT_PROFILE: LocalProfile = {
  id: "local",
  username: "player",
  displayName: "Player",
  bio: "",
  accentColor: "#0a84ff",
  useAvatarAsBanner: false,
  createdAt: 0,
  updatedAt: 0,
};

export const getProfile = (): Promise<LocalProfile> =>
  inTauri() ? invoke<LocalProfile>("get_profile") : Promise.resolve(DEFAULT_PROFILE);

export const saveProfile = (displayName: string, bio: string, accentColor: string): Promise<LocalProfile> =>
  inTauri()
    ? invoke<LocalProfile>("save_profile", { displayName, bio, accentColor })
    : Promise.resolve({ ...DEFAULT_PROFILE, displayName, bio, accentColor });

export const removeUninstalledApi = (): Promise<number> =>
  inTauri() ? invoke<number>("remove_uninstalled") : Promise.resolve(0);

// ---------- Profile pictures ----------
export type ImageKind = "avatar" | "banner";

export const pickImage = (): Promise<string | null> =>
  inTauri() ? invoke<string | null>("pick_image") : Promise.resolve(null);
export const saveProfileImage = (kind: ImageKind, dataUrl: string): Promise<LocalProfile> =>
  inTauri()
    ? invoke<LocalProfile>("save_profile_image", { kind, dataUrl })
    : Promise.reject(new Error("Profile pictures work in the desktop app."));
export const getProfileImage = (kind: ImageKind): Promise<string | null> =>
  inTauri() ? invoke<string | null>("get_profile_image", { kind }) : Promise.resolve(null);
export const clearProfileImage = (kind: ImageKind): Promise<LocalProfile> =>
  inTauri()
    ? invoke<LocalProfile>("clear_profile_image", { kind })
    : Promise.reject(new Error("Profile pictures work in the desktop app."));
export const setUseAvatarAsBanner = (value: boolean): Promise<LocalProfile> =>
  inTauri()
    ? invoke<LocalProfile>("set_use_avatar_as_banner", { value })
    : Promise.reject(new Error("Profile pictures work in the desktop app."));

export type CacheScope = "sgdb" | "rawg" | "igdb";

export const clearIntegrationCache = (scope: CacheScope): Promise<number> =>
  inTauri() ? invoke<number>("clear_integration_cache", { scope }) : Promise.resolve(0);

export const addLibraryGame = (
  source: "steam" | "igdb" | "rawg",
  sourceId: string,
  title: string
): Promise<LibGame> =>
  inTauri()
    ? invoke<LibGame>("add_library_game", { source, sourceId, title })
    : Promise.reject(new Error("Adding games works in the desktop app."));
