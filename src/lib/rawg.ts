import { invoke } from "@tauri-apps/api/core";
import type { IgdbCard, IgdbGame, IgdbLists } from "./igdb";
import { inTauri } from "./window";

// RAWG: game data for every store with a single free API key (no Twitch 2FA needed).
// Reuses the shared IGDB card/list/game shapes for Catalogue, Search, and GamePage.

/** The saved RAWG API key, or null when missing. */
export function rawgKey(s: { rawgKey: string }): string | null {
  const k = s.rawgKey.trim();
  return k || null;
}

/** Personal key when entered, otherwise "" (routes via Cinder's built-in proxy). */
export function rawgCred(s: { rawgKey: string }): string {
  return rawgKey(s) ?? "";
}

const needDesktop = () => Promise.reject(new Error("RAWG loads in the desktop app."));

export const rawgCheck = (apiKey: string): Promise<void> =>
  inTauri() ? invoke<void>("rawg_check", { apiKey }) : needDesktop();

export const rawgLists = (apiKey: string): Promise<IgdbLists> =>
  inTauri() ? invoke<IgdbLists>("rawg_lists", { apiKey }) : needDesktop();

export const rawgSearch = (apiKey: string, term: string): Promise<IgdbCard[]> =>
  inTauri() ? invoke<IgdbCard[]>("rawg_search", { apiKey, term }) : Promise.resolve([]);

export const rawgGame = (apiKey: string, rawgId: number): Promise<IgdbGame> =>
  inTauri() ? invoke<IgdbGame>("rawg_game", { apiKey, rawgId }) : needDesktop();
