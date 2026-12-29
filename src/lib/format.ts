export function formatSize(bytes: number): string {
  if (!bytes) return "Unknown size";
  const gb = bytes / 1024 ** 3;
  return gb >= 1 ? `${gb.toFixed(1)} GB` : `${Math.round(bytes / 1024 ** 2)} MB`;
}

export function formatLastPlayed(ts: number): string {
  if (!ts) return "Never played";
  return new Date(ts * 1000).toLocaleDateString(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
  });
}

export function formatPlaytime(secs: number): string {
  if (!secs) return "No playtime yet";
  const h = Math.floor(secs / 3600);
  const m = Math.floor((secs % 3600) / 60);
  return h > 0 ? `${h} h ${m} min` : `${m} min`;
}

export const SOURCE_LABEL: Record<string, string> = {
  steam: "Steam",
  epic: "Epic Games",
  gog: "GOG",
  riot: "Riot Games",
  ubisoft: "Ubisoft Connect",
  igdb: "IGDB",
  rawg: "RAWG",
  local: "Added by you",
  demo: "Demo",
};

// Removes (R), (TM), and (C) marks and extra spaces from a title for display.
export const tidy = (s: string): string =>
  s.replace(/[\u00AE\u2122\u00A9]/g, "").replace(/\s{2,}/g, " ").trim();
