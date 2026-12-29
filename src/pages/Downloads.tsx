import { useState, type FormEvent } from "react";
import { cleanDisplayTitle, isPlaceholderName, useDownloads } from "../downloads";
import { downloadsOpenPath, type DownloadItem } from "../lib/downloads";

function fmtBytes(n: number): string {
  if (!n || n <= 0) return "0 B";
  const units = ["B", "KB", "MB", "GB", "TB"];
  let val = n;
  let i = 0;
  while (val >= 1024 && i < units.length - 1) {
    val /= 1024;
    i += 1;
  }
  return `${val >= 100 || i === 0 ? val.toFixed(0) : val.toFixed(2)} ${units[i]}`;
}

function fmtEtaLong(secs: number | null): string | null {
  if (secs === null || !Number.isFinite(secs) || secs <= 0) return null;
  if (secs < 60) return `${secs}s left`;
  const m = Math.ceil(secs / 60);
  if (m < 60) return `${m} ${m === 1 ? "minute" : "minutes"} left`;
  const h = Math.floor(m / 60);
  const rem = m % 60;
  return rem > 0 ? `${h}h ${rem}m left` : `${h}h left`;
}

function LinkIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71" />
      <path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71" />
    </svg>
  );
}

function FolderIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />
    </svg>
  );
}

function PauseGlyph() {
  return (
    <svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <rect x="6" y="4" width="4" height="16" rx="1" />
      <rect x="14" y="4" width="4" height="16" rx="1" />
    </svg>
  );
}

function PlayGlyph() {
  return (
    <svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M7 4.5v15l12-7.5z" />
    </svg>
  );
}

function PlusIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true">
      <path d="M12 5v14M5 12h14" />
    </svg>
  );
}

function DownloadCard({ item }: { item: DownloadItem }) {
  const { thumbs, busy, pause, resume, remove } = useDownloads();
  const pct = Math.min(100, Math.max(0, item.progressPct));
  const openTarget = item.targetPath ?? item.saveDir;
  const isMeta = isPlaceholderName(item.name);
  const showBar = !isMeta && (item.status === "active" || item.status === "paused");
  const thumb = thumbs[item.gid] ?? null;
  const eta = fmtEtaLong(item.etaSecs);
  const displayName = isMeta ? "Fetching torrent metadata…" : cleanDisplayTitle(item.name) || item.name;

  const progressSummary = (() => {
    const sizePart =
      item.totalBytes > 0
        ? `${fmtBytes(item.completedBytes)}/${fmtBytes(item.totalBytes)}`
        : fmtBytes(item.completedBytes);
    if (item.status === "paused") return `Paused · ${sizePart} (${pct.toFixed(1)}%)`;
    const speedPart = item.downloadSpeed > 0 ? ` · ↓ ${fmtBytes(item.downloadSpeed)}/s` : "";
    const swarmPart =
      item.isTorrent && item.seeders > 0
        ? ` · ${item.seeders} ${item.seeders === 1 ? "seed" : "seeds"}`
        : "";
    const etaPart = eta ? ` (${eta})` : "";
    return `${sizePart}${speedPart}${swarmPart}${etaPart}`;
  })();

  return (
    <div className="dl-entry">
      <span className="dl-entry-label" title={item.name}>
        {displayName}
      </span>

      <section className={"glass panel dl-card" + (item.status === "active" ? " active" : "")}>
        {thumb && <img className="dl-card-wash" src={thumb} alt="" aria-hidden="true" referrerPolicy="no-referrer" />}

        <div className={"dl-thumb" + (thumb ? " has-img" : "")} aria-hidden="true">
          {thumb ? (
            <img src={thumb} alt="" referrerPolicy="no-referrer" />
          ) : (
            <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
              <path d="M12 3v12" />
              <path d="m7 10 5 5 5-5" />
              <path d="M5 20h14" />
            </svg>
          )}
        </div>

        <div className="dl-card-body">
          <div className="dl-card-head">
            <div className="dl-title-group">
              <h2 className="dl-card-title" title={item.name}>
                {displayName}
              </h2>
              <span className="dl-kind-pill">{item.isTorrent ? "BitTorrent" : "Direct"}</span>
              {item.status === "active" && !isMeta && (
                <span className="dl-live-pct">{pct.toFixed(1)}%</span>
              )}
            </div>
            <div className="dl-item-actions">
              {(item.status === "active" || item.status === "waiting") && !isMeta && (
                <button
                  className="glass pill dl-btn"
                  disabled={busy === `p:${item.gid}`}
                  onClick={() => void pause(item.gid)}
                >
                  <PauseGlyph /> Pause
                </button>
              )}
              {item.status === "paused" && (
                <button
                  className="glass pill primary dl-btn"
                  disabled={busy === `r:${item.gid}`}
                  onClick={() => void resume(item.gid)}
                >
                  <PlayGlyph /> Resume
                </button>
              )}
              {openTarget && !isMeta && (
                <button
                  className="glass pill dl-btn"
                  onClick={() => void downloadsOpenPath(openTarget, Boolean(item.targetPath))}
                >
                  Open
                </button>
              )}
              <button
                className="glass pill dl-btn dl-btn-remove"
                disabled={busy === `x:${item.gid}`}
                onClick={() => void remove(item.gid)}
              >
                Remove
              </button>
            </div>
          </div>

          {showBar ? (
            <div className="dl-card-progress">
              <span className="dl-progress-text">{progressSummary}</span>
              <div
                className="dl-bar"
                role="progressbar"
                aria-valuenow={Math.round(pct)}
                aria-valuemin={0}
                aria-valuemax={100}
              >
                <i className={item.status} style={{ width: `${Math.max(item.status === "active" ? 1 : 0, pct)}%` }} />
              </div>
            </div>
          ) : (
            <p
              className={
                "dl-card-sub" +
                (item.status === "complete" ? " ok" : item.status === "error" ? " bad" : "")
              }
            >
              {isMeta
                ? "Connecting to peers via DHT…"
                : item.status === "waiting"
                ? "Queued"
                : item.status === "complete"
                ? `Complete · ${fmtBytes(item.totalBytes || item.completedBytes)}`
                : item.status === "error"
                ? item.errorMessage ?? "Download error"
                : item.status}
            </p>
          )}
        </div>
      </section>
    </div>
  );
}

export default function Downloads() {
  const {
    status,
    items,
    busy,
    error,
    notice,
    addUri,
    pickTorrent,
    pickDir,
    toggleSeed,
    clearCompleted,
    clearMessages,
  } = useDownloads();
  const [uri, setUri] = useState("");
  const [composerOpen, setComposerOpen] = useState(false);

  const onSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!uri.trim()) return;
    const ok = await addUri(uri);
    if (ok) {
      setUri("");
      setComposerOpen(false);
    }
  };

  const active = items.filter((i) => i.status === "active" || i.status === "paused");
  const queued = items.filter((i) => i.status === "waiting");
  const finished = items.filter(
    (i) => i.status === "complete" || i.status === "error" || i.status === "removed"
  );
  const totalDownSpeed = items.reduce((s, i) => s + (i.status === "active" ? i.downloadSpeed : 0), 0);
  const totalUpSpeed = items.reduce((s, i) => s + (i.status === "active" ? i.uploadSpeed : 0), 0);

  return (
    <div className="page page-pad dl-page">
      <div className="dl-head">
        <div>
          <h1>Downloads</h1>
          <div className="dl-stats-strip">
            <span className={"dl-stat-pill" + (active.length > 0 ? " on" : "")}>
              <i aria-hidden="true" />
              {active.length} active
            </span>
            {queued.length > 0 && <span className="dl-stat-pill">{queued.length} queued</span>}
            {finished.length > 0 && <span className="dl-stat-pill">{finished.length} finished</span>}
            {totalDownSpeed > 0 && (
              <span className="dl-stat-pill speed">↓ {fmtBytes(totalDownSpeed)}/s</span>
            )}
            {totalUpSpeed > 0 && (
              <span className="dl-stat-pill">↑ {fmtBytes(totalUpSpeed)}/s</span>
            )}
          </div>
        </div>
        <div className="dl-head-actions">
          <button
            className={"glass pill" + (composerOpen ? " primary" : "")}
            aria-expanded={composerOpen}
            onClick={() => setComposerOpen((v) => !v)}
          >
            <PlusIcon /> Custom Download
          </button>
          {status?.downloadDir && (
            <button
              className="glass pill"
              onClick={() => void downloadsOpenPath(status.downloadDir, false)}
            >
              <FolderIcon /> Open Folder
            </button>
          )}
          <button className="glass pill" onClick={() => void pickDir()}>
            Change Folder
          </button>
          {finished.length > 0 && (
            <button
              className="glass pill"
              disabled={busy === "clear"}
              onClick={() => void clearCompleted()}
            >
              Clear Finished
            </button>
          )}
        </div>
      </div>

      {composerOpen && (
        <section className="glass panel dl-add dl-expand" aria-label="Add custom download">
          <form className="dl-add-row" onSubmit={onSubmit}>
            <div className="dl-input-wrap">
              <span className="dl-input-ico">
                <LinkIcon />
              </span>
              <input
                className="glass field dl-input"
                type="text"
                placeholder="Paste magnet:? link or https:// URL…"
                spellCheck={false}
                autoComplete="off"
                autoFocus
                value={uri}
                onChange={(e) => {
                  setUri(e.target.value);
                  if (error) clearMessages();
                }}
              />
            </div>
            <button className="glass pill primary" type="submit" disabled={busy !== null || !uri.trim()}>
              {busy === "add" ? "Adding…" : "Download"}
            </button>
            <button className="glass pill" type="button" disabled={busy !== null} onClick={() => void pickTorrent()}>
              <FolderIcon /> .torrent file
            </button>
          </form>

          <div className="dl-meta-bar">
            <span className="dl-path" title={status?.downloadDir ?? ""}>
              <FolderIcon /> Save to: <code>{status?.downloadDir ?? "Downloads\\Cinder"}</code>
            </span>
            <div className="dl-meta-right">
              <button
                type="button"
                className={"dl-seed-toggle" + (status?.seedAfterDone ? " on" : "")}
                onClick={() => void toggleSeed()}
                title="Stop seeding right after completion, or keep seeding up to 60 minutes."
              >
                <i aria-hidden="true" />
                {status?.seedAfterDone ? "Seed 60m after done" : "Stop seeding when done"}
              </button>
              <span className={"dl-engine" + (status?.engineFound ? " ok" : " bad")}>
                <i aria-hidden="true" />
                {status?.engineFound
                  ? status.engineVersion?.replace(/^aria2 version\s*/i, "aria2 v") ?? "aria2 ready"
                  : "Engine missing"}
              </span>
            </div>
          </div>

          {notice && (
            <p className="hint ok" role="status">
              {notice}
            </p>
          )}
          {error && (
            <p className="error" role="alert">
              {error}
            </p>
          )}
        </section>
      )}

      {!composerOpen && (notice || error) && (
        <div className="dl-inline-msg">
          {notice && <p className="hint ok" role="status">{notice}</p>}
          {error && <p className="error" role="alert">{error}</p>}
        </div>
      )}

      {items.length === 0 ? (
        <section className="glass panel dl-empty" aria-label="Empty queue">
          <div className="dl-empty-icon" aria-hidden="true">
            <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
              <path d="M12 3v12" />
              <path d="m7 10 5 5 5-5" />
              <path d="M5 20h14" />
            </svg>
          </div>
          <h2>No downloads yet</h2>
          <p className="hint">
            Click <strong>+ Custom Download</strong> above to paste a <code>magnet:</code> link, pick a{" "}
            <code>.torrent</code> file, or enter a direct <code>https://</code> link.
          </p>
        </section>
      ) : (
        <div className="dl-groups">
          {active.length > 0 && (
            <div className="dl-list">
              {(queued.length > 0 || finished.length > 0) && (
                <h3 className="dl-section-label">Active</h3>
              )}
              {active.map((item) => (
                <DownloadCard key={item.gid} item={item} />
              ))}
            </div>
          )}
          {queued.length > 0 && (
            <div className="dl-list">
              {(active.length > 0 || finished.length > 0) && (
                <h3 className="dl-section-label">Queued</h3>
              )}
              {queued.map((item) => (
                <DownloadCard key={item.gid} item={item} />
              ))}
            </div>
          )}
          {finished.length > 0 && (
            <div className="dl-list">
              {(active.length > 0 || queued.length > 0) && (
                <h3 className="dl-section-label">Finished</h3>
              )}
              {finished.map((item) => (
                <DownloadCard key={item.gid} item={item} />
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
