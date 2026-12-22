import { invoke } from "@tauri-apps/api/core";
import { inTauri } from "./window";

// Asks the app which of several hero pictures looks fullest (least empty space).
export const bestHero = (urls: string[]): Promise<string | null> =>
  inTauri() ? invoke<string | null>("best_hero", { urls }) : Promise.resolve(null);
