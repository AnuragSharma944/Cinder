import { invoke } from "@tauri-apps/api/core";
import { inTauri } from "./window";

export interface DownloadSource {
  id: string;
  name: string;
  url: string;
  enabled: boolean;
  itemCount: number;
  lastSynced: number;
  lastError: string | null;
}

export interface SourceEntry {
  sourceId: string;
  sourceName: string;
  title: string;
  uris: string[];
  fileSize: string | null;
  uploadDate: string | null;
}

const needDesktop = () =>
  Promise.reject(new Error("Custom sources work in the Cinder desktop app."));

export const sourcesList = (): Promise<DownloadSource[]> =>
  inTauri() ? invoke<DownloadSource[]>("sources_list") : Promise.resolve([]);

export const sourcesAdd = (url: string): Promise<DownloadSource> =>
  inTauri() ? invoke<DownloadSource>("sources_add", { url }) : needDesktop();

export const sourcesRefresh = (id: string): Promise<DownloadSource> =>
  inTauri() ? invoke<DownloadSource>("sources_refresh", { id }) : needDesktop();

export const sourcesToggle = (id: string, enabled: boolean): Promise<DownloadSource[]> =>
  inTauri() ? invoke<DownloadSource[]>("sources_toggle", { id, enabled }) : needDesktop();

export const sourcesRemove = (id: string): Promise<DownloadSource[]> =>
  inTauri() ? invoke<DownloadSource[]>("sources_remove", { id }) : needDesktop();

export const sourcesSearch = (query: string): Promise<SourceEntry[]> =>
  inTauri() ? invoke<SourceEntry[]>("sources_search", { query }) : Promise.resolve([]);

const DIRECT_EXT = /\.(zip|7z|rar|tar|gz|xz|iso|exe|msi|bin|torrent)(\?|#|$)/i;

/** Prefers an actual downloadable URI (`magnet:` or direct file extension) over bare web-page URLs. */
export function pickPreferredUri(uris: string[]): string | undefined {
  const magnet = uris.find((u) => u.trim().toLowerCase().startsWith("magnet:?"));
  if (magnet) return magnet;
  const direct = uris.find((u) => DIRECT_EXT.test(u.trim()));
  if (direct) return direct;
  return uris[0];
}
