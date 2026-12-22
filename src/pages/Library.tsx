import { useState } from "react";
import { useLibrary } from "../library";
import Poster from "../components/Poster";
import AddGameDialog from "../components/AddGameDialog";
import ConfirmDialog from "../components/ConfirmDialog";

type Filter = "all" | "installed" | "favorites";

export default function Library({ openGame }: { openGame: (id: string) => void }) {
  const { games, loading, error, rescan, artFor, removeMissing } = useLibrary();
  const [filter, setFilter] = useState<Filter>("all");
  const [q, setQ] = useState("");
  const [adding, setAdding] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const missing = games.filter((g) => !g.installed).length;

  const needle = q.trim().toLowerCase();
  const shown = games.filter(
    (g) =>
      (filter === "all" ||
        (filter === "installed" && g.installed) ||
        (filter === "favorites" && g.favorite)) &&
      g.title.toLowerCase().includes(needle)
  );

  return (
    <div className="page-pad library">
      <div className="lib-head">
        <div>
          <h1>Library</h1>
          <p className="hint">
            {loading ? "Scanning for games..." : `${games.length} games`}
          </p>
        </div>
        <div className="lib-tools">
          <div className="seg" role="radiogroup" aria-label="Filter">
            {(["all", "installed", "favorites"] as Filter[]).map((f) => (
              <button
                key={f}
                role="radio"
                aria-checked={filter === f}
                className={filter === f ? "on" : ""}
                onClick={() => setFilter(f)}
              >
                {f === "all" ? "All" : f === "installed" ? "Installed" : "Favorites"}
              </button>
            ))}
          </div>
          <input
            className="glass field"
            placeholder="Filter games"
            aria-label="Filter games"
            value={q}
            onChange={(e) => setQ(e.target.value)}
          />
          <button className="glass pill" onClick={rescan} disabled={loading}>
            {loading ? "Scanning..." : "Scan for games"}
          </button>
          <button className="glass pill" onClick={() => setAdding(true)}>
            Add game
          </button>
          {missing > 0 && (
            <button className="glass pill" onClick={() => setConfirming(true)}>
              Remove {missing} not installed
            </button>
          )}
        </div>
      </div>

      {error && <p className="error" role="alert">{error}</p>}

      {!loading && games.length === 0 && (
        <div className="glass empty">
          <h2>No games found yet</h2>
          <p>
            Cinder looks for games installed through Steam, Epic Games, and GOG.
            Install a game there, then scan again.
          </p>
          <button className="glass pill" onClick={rescan}>Scan for games</button>
        </div>
      )}

      <div className="lib-grid">
        {shown.map((g) => (
          <Poster
            key={g.id}
            title={g.title}
            urls={artFor(g).cover}
            favorite={g.favorite}
            away={!g.installed}
            chip={g.installed ? undefined : "Not installed"}
            onClick={() => openGame(g.id)}
          />
        ))}
      </div>

      {confirming && (
        <ConfirmDialog
          title={`Remove ${missing} game${missing === 1 ? "" : "s"}?`}
          body="These games are no longer installed. This only removes them from Cinder's library. No files are touched, and a game comes back if you install it again and scan."
          confirmLabel="Remove"
          danger
          onClose={() => setConfirming(false)}
          onConfirm={async () => {
            await removeMissing();
            setConfirming(false);
          }}
        />
      )}

      {adding && (
        <AddGameDialog
          onClose={() => setAdding(false)}
          onAdded={(g) => {
            setAdding(false);
            openGame(g.id);
          }}
        />
      )}
    </div>
  );
}
