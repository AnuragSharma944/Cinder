import { invoke } from "@tauri-apps/api/core";
import { inTauri } from "./window";

export interface DownloadsStatus {
  engineFound: boolean;
  engineVersion: string | null;
  running: boolean;
  downloadDir: string;
  seedAfterDone: boolean;
}

export interface DownloadItem {
  gid: string;
  name: string;
  status: "active" | "waiting" | "paused" | "error" | "complete" | "removed" | string;
  totalBytes: number;
  completedBytes: number;
  downloadSpeed: number;
  uploadSpeed: number;
  connections: number;
  seeders: number;
  progressPct: number;
  etaSecs: number | null;
  errorMessage: string | null;
  saveDir: string;
  targetPath: string | null;
  isTorrent: boolean;
}

const needDesktop = () =>
  Promise.reject(new Error("Downloads work in the Cinder desktop app."));

export const downloadsStatus = (): Promise<DownloadsStatus> =>
  inTauri() ? invoke<DownloadsStatus>("downloads_status") : needDesktop();

export const downloadsList = (): Promise<DownloadItem[]> =>
  inTauri() ? invoke<DownloadItem[]>("downloads_list") : needDesktop();

export const downloadsAddUri = (uri: string): Promise<string> =>
  inTauri() ? invoke<string>("downloads_add_uri", { uri }) : needDesktop();

export const downloadsPickTorrent = (): Promise<string | null> =>
  inTauri() ? invoke<string | null>("downloads_pick_torrent") : needDesktop();

export const downloadsPause = (gid: string): Promise<void> =>
  inTauri() ? invoke<void>("downloads_pause", { gid }) : needDesktop();

export const downloadsResume = (gid: string): Promise<void> =>
  inTauri() ? invoke<void>("downloads_resume", { gid }) : needDesktop();

export const downloadsRemove = (gid: string): Promise<void> =>
  inTauri() ? invoke<void>("downloads_remove", { gid }) : needDesktop();

export const downloadsClearCompleted = (): Promise<void> =>
  inTauri() ? invoke<void>("downloads_clear_completed") : needDesktop();

export const downloadsPickDir = (): Promise<string | null> =>
  inTauri() ? invoke<string | null>("downloads_pick_dir") : needDesktop();

export const downloadsSetSeed = (enabled: boolean): Promise<boolean> =>
  inTauri() ? invoke<boolean>("downloads_set_seed", { enabled }) : needDesktop();

export const downloadsOpenPath = (path: string, select = false): Promise<void> =>
  inTauri() ? invoke<void>("downloads_open_path", { path, select }) : needDesktop();
