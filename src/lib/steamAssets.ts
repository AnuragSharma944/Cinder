import { invoke } from "@tauri-apps/api/core";
import { useEffect, useState } from "react";
import { inTauri } from "./window";

// Image addresses Steam itself publishes for a game (newer games use hashed
// paths that cannot be guessed from the id).
export interface SteamAssets {
  capsule?: string | null; // portrait cover
  hero?: string | null;
  logo?: string | null;
  main?: string | null; // 616x353 store image
  header?: string | null;
}

const cache = new Map<number, SteamAssets>();

export function clearSteamAssetsCache(): void {
  cache.clear();
}

export async function loadSteamAssets(ids: number[]): Promise<Record<number, SteamAssets>> {
  const missing = ids.filter((id) => !cache.has(id));
  if (missing.length > 0 && inTauri()) {
    try {
      const res = await invoke<Record<string, SteamAssets>>("steam_assets", { appIds: missing });
      for (const id of missing) cache.set(id, res[String(id)] ?? {});
    } catch {
      /* offline: the guessed addresses are used instead */
    }
  }
  const out: Record<number, SteamAssets> = {};
  for (const id of ids) out[id] = cache.get(id) ?? {};
  return out;
}

export function useSteamAssets(ids: number[]): Record<number, SteamAssets> {
  const [map, setMap] = useState<Record<number, SteamAssets>>({});
  const key = ids.join(",");
  useEffect(() => {
    if (ids.length === 0) return;
    let off = false;
    loadSteamAssets(ids).then((r) => {
      if (!off) setMap(r);
    });
    return () => {
      off = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return map;
}
