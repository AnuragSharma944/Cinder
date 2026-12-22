import { invoke } from "@tauri-apps/api/core";
import { inTauri } from "./window";

export interface DriveGameStatus {
  signedIn: boolean;
  folderName: string;
  hasBackup: boolean;
  updatedAt?: number | null;
  sizeBytes?: number | null;
  files?: number | null;
  deviceId?: string | null;
  lastSyncedSha?: string | null;
  cloudSha?: string | null;
}

export interface CloudManifest {
  deviceId: string;
  updatedAt: number;
  sha256: string;
  sizeBytes: number;
  files: number;
  gameTitle: string;
  ludusaviName: string;
  fileName: string;
}

const needDesktop = () => Promise.reject(new Error("Google Drive sync works in the desktop app."));

export const driveGameStatus = (gameId: string): Promise<DriveGameStatus> =>
  inTauri() ? invoke<DriveGameStatus>("drive_game_status", { gameId }) : needDesktop();

export const driveBackupGame = (gameId: string): Promise<CloudManifest> =>
  inTauri() ? invoke<CloudManifest>("drive_backup_game", { gameId }) : needDesktop();

export const driveRestoreGame = (gameId: string): Promise<CloudManifest> =>
  inTauri() ? invoke<CloudManifest>("drive_restore_game", { gameId }) : needDesktop();
