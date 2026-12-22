import { useEffect, useState } from "react";
import { driveBackupGame, driveGameStatus, driveRestoreGame, type DriveGameStatus } from "../lib/drive";
import { savesRun, savesStatus, type SavesAction, type SavesRun, type SavesStatus } from "../lib/saves";
import { formatLastPlayed, formatSize } from "../lib/format";
import ConfirmDialog from "./ConfirmDialog";

// "Game saves" on a library game's page: local backups + Google Drive cloud sync.
export default function SavesCard({ gameId, onSetup }: { gameId: string; onSetup: () => void }) {
  const [status, setStatus] = useState<SavesStatus | null>(null);
  const [drive, setDrive] = useState<DriveGameStatus | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  const [restore, setRestore] = useState<SavesRun | null>(null);
  const [restoreCloud, setRestoreCloud] = useState(false);

  const loadDrive = () => {
    driveGameStatus(gameId).then(setDrive).catch(() => setDrive(null));
  };

  useEffect(() => {
    savesStatus().then(setStatus).catch(() => setStatus(null));
    loadDrive();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [gameId]);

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

  const backupToDrive = async () => {
    setBusy("Uploading save to Google Drive...");
    setNote(null);
    try {
      const m = await driveBackupGame(gameId);
      setNote({ ok: true, text: `Synced to Google Drive (${formatSize(m.sizeBytes)}, ${m.files} file${m.files === 1 ? "" : "s"}).` });
      loadDrive();
    } catch (e) {
      setNote({ ok: false, text: String(e instanceof Error ? e.message : e) });
    } finally {
      setBusy(null);
    }
  };

  const doRestoreFromDrive = async () => {
    setRestoreCloud(false);
    setBusy("Downloading and restoring from Google Drive...");
    setNote(null);
    try {
      const m = await driveRestoreGame(gameId);
      setNote({ ok: true, text: `Restored from Google Drive (${formatSize(m.sizeBytes)}, verified SHA-256).` });
      loadDrive();
    } catch (e) {
      setNote({ ok: false, text: String(e instanceof Error ? e.message : e) });
    } finally {
      setBusy(null);
    }
  };

  return (
    <section className="glass saves-card" aria-labelledby="saves-h">
      <h2 id="saves-h">Game saves</h2>

      {status && !status.installed ? (
        <>
          <p className="hint">
            Backing up saves needs the save engine set up first in Settings.
          </p>
          <button className="glass pill" onClick={onSetup}>Set up in Settings</button>
        </>
      ) : (
        <>
          <p className="hint">
            Local folder: <span className="path-inline">{status?.dir ?? "..."}</span>
          </p>
          <div className="pic-actions">
            <button className="glass pill" onClick={check} disabled={!!busy || !status}>Check saves</button>
            <button className="glass pill" onClick={backup} disabled={!!busy || !status}>Back up locally</button>
            <button className="glass pill" onClick={askRestore} disabled={!!busy || !status}>Restore local</button>
          </div>
        </>
      )}

      <div className="row-block">
        <span className="label">Google Drive cloud</span>
        {!drive ? (
          <p className="hint">Checking Google Drive...</p>
        ) : !drive.signedIn ? (
          <p className="hint">Sign in under Settings &gt; Account to sync this game’s saves to <code>Cinder Saves/{drive.folderName}</code>.</p>
        ) : (
          <>
            <p className="hint">
              {drive.hasBackup
                ? `Cloud backup in Cinder Saves/${drive.folderName} · ${drive.sizeBytes ? formatSize(drive.sizeBytes) : ""} · ${drive.updatedAt ? formatLastPlayed(drive.updatedAt) : ""}`
                : `No cloud backup yet (will be saved in Cinder Saves/${drive.folderName}).`}
            </p>
            <div className="pic-actions">
              <button className="glass pill primary" onClick={backupToDrive} disabled={!!busy || !status?.installed}>
                Back up to Drive
              </button>
              <button
                className="glass pill"
                onClick={() => setRestoreCloud(true)}
                disabled={!!busy || !drive.hasBackup || !status?.installed}
              >
                Restore from Drive
              </button>
            </div>
          </>
        )}
      </div>

      {busy && <p className="hint" role="status">{busy}</p>}
      {note && (
        <p className={note.ok ? "hint ok" : "error"} role={note.ok ? "status" : "alert"}>
          {note.text}
        </p>
      )}

      {restore && (
        <ConfirmDialog
          title="Restore local saves?"
          body={`This will put ${size(restore)} from your local backup onto this PC. Close the game first. Your current saves are backed up safely before anything is replaced.`}
          confirmLabel="Restore"
          onClose={() => setRestore(null)}
          onConfirm={doRestore}
        />
      )}

      {restoreCloud && drive && (
        <ConfirmDialog
          title="Restore from Google Drive?"
          body={`This will download the verified save backup (${drive.sizeBytes ? formatSize(drive.sizeBytes) : "zip"}) from Cinder Saves/${drive.folderName} and restore it onto this PC. Close the game first. Your current saves are backed up safely first.`}
          confirmLabel="Restore"
          onClose={() => setRestoreCloud(false)}
          onConfirm={doRestoreFromDrive}
        />
      )}
    </section>
  );
}
