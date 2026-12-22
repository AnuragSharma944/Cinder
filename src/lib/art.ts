// Placeholder artwork until real covers arrive (step 3): a stable gradient
// derived from the game's title, so each game keeps its own colors.
export function colorsFor(title: string): [string, string] {
  let h = 0;
  for (const ch of title) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  const hue = h % 360;
  return [`hsl(${hue} 52% 52%)`, `hsl(${(hue + 40) % 360} 40% 14%)`];
}

export function gradientFor(title: string): string {
  const [a, b] = colorsFor(title);
  return `linear-gradient(160deg, ${a}, ${b})`;
}

// ---------- Steam artwork ----------
// Each game has a portrait cover, a wide hero, a logo, and a header image.
// Older games use the plain addresses below; some newer games use hashed paths
// that only Steam's app info lists, so every image is tried from several hosts
// and the components fall back to the store header or a gradient.
const HOSTS = [
  "https://shared.akamai.steamstatic.com/store_item_assets/steam/apps",
  "https://cdn.cloudflare.steamstatic.com/steam/apps",
];
const urls = (id: number, file: string) => HOSTS.map((h) => `${h}/${id}/${file}`);

export const coverUrls = (id: number) => urls(id, "library_600x900.jpg");
export const heroUrls = (id: number) => urls(id, "library_hero.jpg");
export const logoUrls = (id: number) => urls(id, "logo.png");
export const headerUrls = (id: number) => urls(id, "header.jpg");

// 616x353: Steam's main store image. Almost exactly 16:9, so it fills a wide card
// with no cropping, and it already has the game's logo on it.
export const capsuleUrls = (id: number) => urls(id, "capsule_616x353.jpg");
