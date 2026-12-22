import { useEffect, useState } from "react";
import { savesRun, savesStatus, type SavesAction, type SavesRun, type SavesStatus } from "../lib/saves";
import { formatSize } from "../lib/format";
import ConfirmDialog from "./ConfirmDialog";

// "Game saves" on a library game's page: check, back up, and restore (through Ludusavi).
export default function SavesCard({ gameId, onSetup }: { gameId: string; onSetup: () => void }) {
  const [status, setStatus] = useState<SavesStatus | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  const [restore, setRestore] = useState<SavesRun | null>(null);

  useEffect(() => {
    savesStatus().then(setStatus).catch(() => setStatus(null));
  }, []);

  const size = (r: SavesRun) => `${r.files} file${r.files === 1 ? "" : "s"}${r.bytes ? `, ${formatSize(r.bytes)}` : ""}`;

  const run = async (action: SavesAction, label: string): Promise<SavesRun | null> => {
    setBusy(label);
    setNote(null);
    try {
      return await savesRun(gameId, action);
    } catch (e) {
      setNote({ ok: false, text: String(e instanceof Error ? e.message : e) });
      return null;
    } finally {
      setBusy(null);
    }
  };

  const check = async () => {
    const r = await run("scan", "Checking...");
    if (r) setNote({ ok: r.found, text: r.found ? `Found ${size(r)} to back up.` : r.message ?? "No saves found." });
  };
  const backup = async () => {
    const r = await run("backup", "Backing up...");
    if (r) setNote({ ok: r.found && !r.message, text: r.found ? `Backed up ${size(r)}.${r.message ? " " + r.message : ""}` : r.message ?? "Nothing was backed up." });
  };
  const askRestore = async () => {
    const r = await run("restore_preview", "Looking for a backup...");
    if (!r) return;
    if (r.found) setRestore(r);
    else setNote({ ok: false, text: r.message ?? "No backup found." });
  };
  const doRestore = async () => {
    setRestore(null);
    const r = await run("restore", "Restoring...");
    if (r) setNote({ ok: r.found && !r.message, text: r.found ? `Restored ${size(r)}.${r.message ? " " + r.message : ""}` : r.message ?? "Nothing was restored." });
  };

  return (
    <section className="glass saves-card" aria-labelledby="saves-h">
      <h2 id="saves-h">Game saves</h2>

      {status && !status.installed ? (
        <>
          <p className="hint">
            Backing up saves needs Ludusavi, a free tool. Cinder uses your copy and does not change your own Ludusavi settings.
          </p>
          <button className="glass pill" onClick={onSetup}>Set up in Settings</button>
        </>
      ) : (
        <>
          <p className="hint">
            Backups go to: <span className="path-inline">{status?.dir ?? "..."}</span>
          </p>
          <div className="pic-actions">
            <button className="glass pill" onClick={check} disabled={!!busy || !status}>Check saves</button>
            <button className="glass pill" onClick={backup} disabled={!!busy || !status}>Back up now</button>
            <button className="glass pill" onClick={askRestore} disabled={!!busy || !status}>Restore</button>
          </div>
        </>
      )}

      {busy && <p className="hint" role="status">{busy}</p>}
      {note && (
        <p className={note.ok ? "hint ok" : "error"} role={note.ok ? "status" : "alert"}>
          {note.text}
        </p>
      )}

      {restore && (
        <ConfirmDialog
          title="Restore saves?"
          body={`This will put ${size(restore)} from your backup onto this PC. Close the game first. Your current saves are backed up to a safe place before anything is replaced.`}
          confirmLabel="Restore"
          onClose={() => setRestore(null)}
          onConfirm={doRestore}
        />
      )}
    </section>
  );
}
