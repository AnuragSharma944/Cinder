import { useEffect, useState } from "react";
import { addLocalGame, pickExecutable, type LibGame } from "../lib/api";
import { sgdbSearch, type SgdbGame } from "../lib/sgdb";
import { useLibrary } from "../library";
import { useSettings } from "../settings";

// Folder and file names that say nothing about the game.
const GENERIC = /^(bin|bins|binaries|win64|win32|x64|x86|game|games|launcher|shipping|release|client|app|data|retail|main|start|run|play)$/i;

function cleanName(s: string): string {
  return s
    .replace(/\.(exe|lnk)$/i, "")
    // a trailing website-like tag, e.g. "Game Name.example.net"
    .replace(/[\s._-]+(?:[a-z0-9-]+\.)?(?:net|com|org|io|info|to|me|ru|cc)$/i, "")
    .replace(/-win(64|32)(-shipping)?$/i, "")
    .replace(/_/g, " ")
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/\s+/g, " ")
    .trim();
}

// Guesses the game's name: the program's own name first, then the nearest
// folder that is not just "Binaries", "Win64", "Launcher", and so on.
export function guessTitle(path: string): string {
  const parts = path.split(/[\\/]/).filter(Boolean);
  const file = parts.pop() ?? "";
  const stem = file.replace(/\.exe$/i, "");
  const candidates = [stem, ...parts.reverse()];
  for (const c of candidates) {
    if (GENERIC.test(c) || c.endsWith(":")) continue;
    const name = cleanName(c);
    if (name.length >= 2) return name;
  }
  return cleanName(stem);
}

export default function AddGameDialog({
  onClose,
  onAdded,
}: {
  onClose: () => void;
  onAdded: (g: LibGame) => void;
}) {
  const { settings } = useSettings();
  const { reload } = useLibrary();
  const key = settings.sgdbKey.trim();

  const [exe, setExe] = useState<string | null>(null);
  const [title, setTitle] = useState("");
  const [matches, setMatches] = useState<SgdbGame[]>([]);
  const [sgdbId, setSgdbId] = useState<number | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  // Look the name up on SteamGridDB as you type (after a short pause).
  useEffect(() => {
    const term = title.trim();
    if (!key || term.length < 2) {
      setMatches([]);
      return;
    }
    const t = window.setTimeout(() => {
      sgdbSearch(key, term)
        .then((r) => setMatches(r.slice(0, 6)))
        .catch((e) => setError(String(e instanceof Error ? e.message : e)));
    }, 400);
    return () => window.clearTimeout(t);
  }, [title, key]);

  const choose = async () => {
    setError(null);
    try {
      const path = await pickExecutable();
      if (!path) return;
      setExe(path);
      setTitle(guessTitle(path));
      setSgdbId(undefined);
    } catch (e) {
      setError(String(e));
    }
  };

  const add = async () => {
    if (!exe || !title.trim()) return;
    setBusy(true);
    setError(null);
    try {
      const g = await addLocalGame(title.trim(), exe, sgdbId);
      await reload();
      onAdded(g);
    } catch (e) {
      setError(String(e instanceof Error ? e.message : e));
      setBusy(false);
    }
  };

  return (
    <div className="dialog-backdrop" onClick={onClose}>
      <div
        className="glass dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="add-title"
        onClick={(e) => e.stopPropagation()}
      >
        <h2 id="add-title">Add a game</h2>
        <p className="hint">Pick the program you launch the game with.</p>

        <div className="dialog-row">
          <button className="glass pill" onClick={choose} autoFocus>
            {exe ? "Choose a different file" : "Choose file"}
          </button>
          {exe && <span className="path" title={exe}>{exe}</span>}
        </div>

        {exe && (
          <>
            <label className="label" htmlFor="game-name">Name</label>
            <input
              id="game-name"
              className="glass field full"
              value={title}
              onChange={(e) => {
                setTitle(e.target.value);
                setSgdbId(undefined);
              }}
            />

            {key ? (
              matches.length > 0 && (
                <div className="matches" role="listbox" aria-label="SteamGridDB matches">
                  <p className="hint">Pick the right game to get its cover and art:</p>
                  {matches.map((m) => (
                    <button
                      key={m.id}
                      role="option"
                      aria-selected={sgdbId === m.id}
                      className={"match" + (sgdbId === m.id ? " on" : "")}
                      onClick={() => {
                        setTitle(m.name);
                        setSgdbId(m.id);
                      }}
                    >
                      {m.name}
                      {m.verified && <span className="sug-tag">verified</span>}
                    </button>
                  ))}
                </div>
              )
            ) : (
              <p className="hint">
                Add a SteamGridDB key in Settings to fetch names, covers, and art
                automatically. You can still add the game now.
              </p>
            )}
          </>
        )}

        {error && <p className="error" role="alert">{error}</p>}

        <div className="dialog-actions">
          <button className="glass pill" onClick={onClose}>Cancel</button>
          <button
            className="glass pill primary"
            disabled={!exe || !title.trim() || busy}
            onClick={add}
          >
            {busy ? "Adding..." : "Add to library"}
          </button>
        </div>
      </div>
    </div>
  );
}
