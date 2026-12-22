import {
  createContext,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from "react";

export type GlassMode = "full" | "simple" | "off";

export interface Settings {
  glass: GlassMode; // full = refraction + rim + blur, simple = blur only, off = flat
  blur: number; // px, 0-40
  transparency: number; // 0-100, higher = more see-through
  reduceMotion: boolean;
  autoCheckUpdates: boolean;
  sgdbKey: string; // SteamGridDB API key for covers, icons, and logos
  rawgKey: string; // RAWG.io API key: games from every store (no Twitch needed)
  igdbClientId: string; // IGDB (Twitch) credentials: games from every store
  igdbClientSecret: string;
  profileName: string;
  profileBio: string;
  profileColor: string; // avatar and banner accent
}

const DEFAULTS: Settings = {
  glass: "full",
  blur: 14,
  transparency: 60,
  reduceMotion: false,
  autoCheckUpdates: true,
  sgdbKey: "",
  rawgKey: "",
  igdbClientId: "",
  igdbClientSecret: "",
  profileName: "Player",
  profileBio: "",
  profileColor: "#0a84ff",
};
const KEY = "lumen.settings.v1";

function load(): Settings {
  try {
    const raw = localStorage.getItem(KEY);
    return raw ? { ...DEFAULTS, ...JSON.parse(raw) } : DEFAULTS;
  } catch {
    return DEFAULTS;
  }
}

interface Ctx {
  settings: Settings;
  update: (patch: Partial<Settings>) => void;
}
const SettingsContext = createContext<Ctx | null>(null);

export function SettingsProvider({ children }: { children: ReactNode }) {
  const [settings, setSettings] = useState<Settings>(load);

  useEffect(() => {
    const root = document.documentElement;
    root.dataset.glass = settings.glass;
    root.dataset.motion = settings.reduceMotion ? "reduced" : "full";
    root.style.setProperty("--glass-blur", `${settings.blur}px`);
    // Smoked-glass fill opacity: 0.9 (opaque) down to 0.2 (very clear).
    root.style.setProperty(
      "--glass-alpha",
      String(0.9 - (settings.transparency / 100) * 0.7)
    );
    try {
      localStorage.setItem(KEY, JSON.stringify(settings));
    } catch {
      /* storage unavailable: settings just won't persist */
    }
  }, [settings]);

  const update = (patch: Partial<Settings>) =>
    setSettings((s) => ({ ...s, ...patch }));

  return (
    <SettingsContext.Provider value={{ settings, update }}>
      {children}
    </SettingsContext.Provider>
  );
}

export function useSettings(): Ctx {
  const ctx = useContext(SettingsContext);
  if (!ctx) throw new Error("useSettings must be used inside SettingsProvider");
  return ctx;
}
