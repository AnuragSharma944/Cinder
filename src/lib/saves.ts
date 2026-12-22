import { invoke } from "@tauri-apps/api/core";
import { inTauri } from "./window";

// Game save backup and restore, done by Ludusavi (the user's own installed copy).

export interface SavesStatus {
  installed: boolean;
  toolPath?: string | null;
  version?: string | null;
  dir: string;
}
export interface SavesRun {
  name: string;
  found: boolean;
  files: number;
  bytes: number;
  message?: string | null;
}
export type SavesAction = "scan" | "backup" | "restore_preview" | "restore";

const needDesktop = () => Promise.reject(new Error("Save backups work in the desktop app."));

export const savesStatus = (): Promise<SavesStatus> =>
  inTauri() ? invoke<SavesStatus>("saves_status") : needDesktop();
export const savesPickDir = (): Promise<SavesStatus> =>
  inTauri() ? invoke<SavesStatus>("saves_pick_dir") : needDesktop();
export const savesPickTool = (): Promise<SavesStatus> =>
  inTauri() ? invoke<SavesStatus>("saves_pick_tool") : needDesktop();
export const savesRun = (gameId: string, action: SavesAction): Promise<SavesRun> =>
  inTauri() ? invoke<SavesRun>("saves_run", { gameId, action }) : needDesktop();
