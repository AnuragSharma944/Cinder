import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import { inTauri } from "./window";

export interface UpdateStatus {
  currentVersion: string;
  configured: boolean;
  endpoint?: string | null;
}

export interface UpdateInfo {
  status: "unconfigured" | "up_to_date" | "available";
  currentVersion: string;
  version?: string | null;
  date?: string | null;
  notes?: string | null;
}

export interface UpdateProgress {
  downloaded: number;
  total?: number | null;
}

const needDesktop = () => Promise.reject(new Error("Updates work in the desktop app."));

export const updateStatus = (): Promise<UpdateStatus> =>
  inTauri() ? invoke<UpdateStatus>("update_status") : needDesktop();

export const updateCheck = (): Promise<UpdateInfo> =>
  inTauri() ? invoke<UpdateInfo>("update_check") : needDesktop();

export const updateInstall = (): Promise<void> =>
  inTauri() ? invoke<void>("update_install") : needDesktop();

export const onUpdateProgress = (cb: (p: UpdateProgress) => void): Promise<UnlistenFn> =>
  inTauri()
    ? listen<UpdateProgress>("update-progress", (e) => cb(e.payload))
    : Promise.resolve(() => {});
