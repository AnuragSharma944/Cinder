import { invoke } from "@tauri-apps/api/core";
import { inTauri } from "./window";

export interface Capsule {
  id: number;
  name: string;
  header: string;
}
export interface Screenshot {
  thumb: string;
  full: string;
}
export interface Details {
  appId: number;
  name: string;
  shortDescription: string;
  developers: string[];
  publishers: string[];
  releaseDate: string;
  genres: string[];
  headerImage: string;
  screenshots: Screenshot[];
  reviewDesc: string;
  totalReviews: number;
}
export interface Featured {
  newPopular: Capsule[];
  topSellers: Capsule[];
  onSale: Capsule[];
  upcoming: Capsule[];
}

const needDesktop = () =>
  Promise.reject(new Error("Steam data loads in the desktop app."));

export const steamDetails = (appId: number): Promise<Details> =>
  inTauri() ? invoke<Details>("steam_details", { appId }) : needDesktop();
export const steamFeatured = (): Promise<Featured> =>
  inTauri() ? invoke<Featured>("steam_featured") : needDesktop();
export const steamSearch = (term: string): Promise<Capsule[]> =>
  inTauri() ? invoke<Capsule[]>("steam_search", { term }) : Promise.resolve([]);
export const findSteamApp = (title: string): Promise<number | null> =>
  inTauri() ? invoke<number | null>("find_steam_app", { title }) : Promise.resolve(null);
export const openStorePage = (appId: number): Promise<void> =>
  inTauri() ? invoke<void>("open_store_page", { appId }) : Promise.resolve();
export const steamLocalIcon = (appId: number): Promise<string | null> =>
  inTauri() ? invoke<string | null>("steam_local_icon", { appId }) : Promise.resolve(null);
