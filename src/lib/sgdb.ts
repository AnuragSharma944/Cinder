import { invoke } from "@tauri-apps/api/core";
import { inTauri } from "./window";

export interface SgdbGame {
  id: number;
  name: string;
  verified: boolean;
}
export interface SgdbAssets {
  gameId: number;
  name: string;
  grid?: string | null; // portrait cover
  hero?: string | null; // wide banner
  logo?: string | null;
  icon?: string | null;
}

export const sgdbSearch = (apiKey: string, term: string): Promise<SgdbGame[]> =>
  inTauri() ? invoke<SgdbGame[]>("sgdb_search", { apiKey, term }) : Promise.resolve([]);

export const sgdbAssets = (
  apiKey: string,
  gameId: string,
  title: string,
  steamAppId?: number
): Promise<SgdbAssets> =>
  inTauri()
    ? invoke<SgdbAssets>("sgdb_assets", { apiKey, gameId, title, steamAppId: steamAppId ?? null })
    : Promise.reject(new Error("SteamGridDB art loads in the desktop app."));

export const sgdbCover = (apiKey: string, appId: number, title: string): Promise<string | null> =>
  inTauri()
    ? invoke<string | null>("sgdb_cover", { apiKey, appId, title })
    : Promise.resolve(null);

export const sgdbCoverByTitle = (
  apiKey: string,
  cacheKey: string,
  title: string,
  steamAppId?: number
): Promise<string | null> =>
  inTauri()
    ? invoke<string | null>("sgdb_cover_title", {
        apiKey,
        cacheKey,
        title,
        steamAppId: steamAppId ?? null,
      })
    : Promise.resolve(null);
