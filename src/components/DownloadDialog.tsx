import { useEffect, useState } from "react";
import { openStoreLink, type StoreLink } from "../lib/igdb";

const LABEL: Record<string, string> = {
  steam: "Steam",
  epic: "Epic Games Store",
  gog: "GOG",
  itch: "itch.io",
};

// Where to get the game. Today these are the official stores. More sources (for
// example your own server) will be added here later.
export default function DownloadDialog({
  title,
  stores,
  onClose,
}: {
  title: string;
  stores: StoreLink[];
  onClose: () => void;
}) {
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const open = async (url: string) => {
    setError(null);
    try {
      await openStoreLink(url);
    } catch (e) {
      setError(String(e instanceof Error ? e.message : e));
    }
  };

  return (
    <div className="dialog-backdrop" onClick={onClose}>
      <div
        className="glass dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="dl-title"
        onClick={(e) => e.stopPropagation()}
      >
        <h2 id="dl-title">Download {title}</h2>

        {stores.length > 0 ? (
          <div className="matches">
            <p className="hint">Choose where to get it:</p>
            {stores.map((s) => (
              <div key={s.url} className="dl-row">
                <span className="dl-name">{LABEL[s.store] ?? s.store}</span>
                {s.store === "steam" && s.appId ? (
                  <button className="glass pill" onClick={() => open(`steam://install/${s.appId}`)}>
                    Install with Steam
                  </button>
                ) : (
                  <button className="glass pill" onClick={() => open(s.url)}>
                    Open store
                  </button>
                )}
              </div>
            ))}
          </div>
        ) : (
          <p className="hint">
            No PC store was found for this game. More download sources will be added in a later update.
          </p>
        )}

        {error && <p className="error" role="alert">{error}</p>}

        <div className="dialog-actions">
          <button className="glass pill" onClick={onClose}>Close</button>
        </div>
      </div>
    </div>
  );
}
