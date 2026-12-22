import { invoke } from "@tauri-apps/api/core";
import { inTauri } from "./window";

// IGDB: game data for every store. It has covers, artworks, and screenshots,
// but no logos or icons (those still come from Steam and SteamGridDB).

export interface IgdbCard {
  id: number;
  name: string;
  cover?: string | null;
  release?: string | null;
}
export interface IgdbLists {
  newPopular: IgdbCard[];
  topRated: IgdbCard[];
  popular: IgdbCard[];
  upcoming: IgdbCard[];
}
export interface StoreLink {
  store: string; // "steam" | "epic" | "gog" | "itch"
  url: string;
  appId?: string | null;
}
export interface IgdbShot {
  thumb: string;
  full: string;
}
export interface IgdbGame {
  id: number;
  name: string;
  summary: string;
  releaseDate: string;
  genres: string[];
  developers: string[];
  platforms: string[];
  rating?: number | null;
  ratingCount: number;
  cover?: string | null;
  hero?: string | null;
  screenshots: IgdbShot[];
  stores: StoreLink[];
}
export interface IgdbArt {
  igdbId: number;
  cover?: string | null;
  hero?: string | null;
  screenshots: string[];
}

export interface IgdbKeys {
  id: string;
  secret: string;
}

export const PROXY_IGDB: IgdbKeys = { id: "", secret: "" };

/** The saved credentials, or null if either one is missing. */
export function igdbKeys(s: { igdbClientId: string; igdbClientSecret: string }): IgdbKeys | null {
  const id = s.igdbClientId.trim();
  const secret = s.igdbClientSecret.trim();
  return id && secret ? { id, secret } : null;
}

/** Personal credentials when entered, otherwise empty (routes via Cinder's built-in proxy). */
export function igdbCreds(s: { igdbClientId: string; igdbClientSecret: string }): IgdbKeys {
  return igdbKeys(s) ?? PROXY_IGDB;
}

const needDesktop = () => Promise.reject(new Error("IGDB loads in the desktop app."));

export const igdbCheck = (k: IgdbKeys): Promise<void> =>
  inTauri() ? invoke<void>("igdb_check", { clientId: k.id, clientSecret: k.secret }) : needDesktop();
export const igdbLists = (k: IgdbKeys): Promise<IgdbLists> =>
  inTauri() ? invoke<IgdbLists>("igdb_lists", { clientId: k.id, clientSecret: k.secret }) : needDesktop();
export const igdbSearch = (k: IgdbKeys, term: string): Promise<IgdbCard[]> =>
  inTauri()
    ? invoke<IgdbCard[]>("igdb_search", { clientId: k.id, clientSecret: k.secret, term })
    : Promise.resolve([]);
export const igdbGame = (k: IgdbKeys, igdbId: number): Promise<IgdbGame> =>
  inTauri()
    ? invoke<IgdbGame>("igdb_game", { clientId: k.id, clientSecret: k.secret, igdbId })
    : needDesktop();
export const igdbArt = (k: IgdbKeys, gameId: string, title: string): Promise<IgdbArt | null> =>
  inTauri()
    ? invoke<IgdbArt | null>("igdb_art", { clientId: k.id, clientSecret: k.secret, gameId, title })
    : Promise.resolve(null);
export const openStoreLink = (url: string): Promise<void> =>
  inTauri() ? invoke<void>("open_store_link", { url }) : Promise.resolve();
