import { invoke } from "@tauri-apps/api/core";
import { inTauri } from "./window";

export interface GoogleStatus {
  configured: boolean;
  signedIn: boolean;
  clientId: string;
  hasSecret: boolean;
  email?: string | null;
  name?: string | null;
  picture?: string | null;
}

const needDesktop = () => Promise.reject(new Error("Google sign-in works in the desktop app."));

export const googleStatus = (): Promise<GoogleStatus> =>
  inTauri() ? invoke<GoogleStatus>("google_status") : needDesktop();

export const googleSaveClient = (clientId: string, clientSecret?: string): Promise<GoogleStatus> =>
  inTauri()
    ? invoke<GoogleStatus>("google_save_client", {
        clientId,
        clientSecret: clientSecret?.trim() ? clientSecret.trim() : null,
      })
    : needDesktop();

export const googleSignIn = (): Promise<GoogleStatus> =>
  inTauri() ? invoke<GoogleStatus>("google_sign_in") : needDesktop();

export const googleSignOut = (): Promise<GoogleStatus> =>
  inTauri() ? invoke<GoogleStatus>("google_sign_out") : needDesktop();

export const googleSyncProfile = (): Promise<import("./api").LocalProfile> =>
  inTauri()
    ? invoke<import("./api").LocalProfile>("google_sync_profile")
    : Promise.reject(new Error("Desktop only."));
