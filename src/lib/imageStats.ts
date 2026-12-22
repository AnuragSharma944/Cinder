import { invoke } from "@tauri-apps/api/core";
import { inTauri } from "./window";

export interface ImageStats {
  accent: string; // "#rrggbb"
  luminance: number; // 0 dark .. 1 light
}

// One picture is analyzed at a time, and each answer is remembered, so a page
// full of posters never floods the app (the backend also saves every answer).
const cache = new Map<string, Promise<ImageStats | null>>();
let chain: Promise<unknown> = Promise.resolve();

export function imageStats(url: string): Promise<ImageStats | null> {
  if (!inTauri()) return Promise.resolve(null);
  let p = cache.get(url);
  if (!p) {
    p = new Promise<ImageStats | null>((resolve) => {
      chain = chain.then(async () => {
        try {
          resolve(await invoke<ImageStats>("image_stats", { url }));
        } catch {
          resolve(null);
        }
        await new Promise((r) => window.setTimeout(r, 30));
      });
    });
    cache.set(url, p);
  }
  return p;
}

function hexToHsl(hex: string): { h: number; s: number; l: number } {
  const n = parseInt(hex.replace("#", ""), 16);
  const r = ((n >> 16) & 255) / 255;
  const g = ((n >> 8) & 255) / 255;
  const b = (n & 255) / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  const d = max - min;
  let h = 0;
  let s = 0;
  if (d !== 0) {
    s = d / (1 - Math.abs(2 * l - 1));
    if (max === r) h = ((g - b) / d) % 6;
    else if (max === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
    h = Math.round(h * 60);
    if (h < 0) h += 360;
  }
  return { h, s, l };
}

// A rich, dark card background built from a game's accent color.
export function accentGradient(hex: string): string {
  const { h, s, l } = hexToHsl(hex);
  const sat = Math.max(35, Math.min(80, Math.round(s * 100)));
  const top = Math.max(24, Math.min(42, Math.round(l * 100)));
  return `linear-gradient(160deg, hsl(${h} ${sat}% ${top}%), hsl(${h} ${Math.round(sat * 0.8)}% 9%))`;
}
