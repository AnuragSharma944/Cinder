import { useEffect, useState, type ReactElement } from "react";
import { igdbCheck, igdbKeys } from "../lib/igdb";
import { savesPickDir, savesPickTool, savesStatus, type SavesStatus } from "../lib/saves";
import { useSettings, type GlassMode } from "../settings";
import { useUpdates } from "../updates";
import type { SettingsSection } from "../types";

type Section = SettingsSection;

const svg = {
  width: 18,
  height: 18,
  viewBox: "0 0 24 24",
  fill: "none",
  stroke: "currentColor",
  strokeWidth: 1.8,
  strokeLinecap: "round" as const,
  strokeLinejoin: "round" as const,
  "aria-hidden": true,
};

// Line icons in the style of Apple's system symbols.
const AppearanceIcon = () => (
  <svg {...svg}>
    <circle cx="12" cy="12" r="8.5" />
    <path d="M12 3.5a8.5 8.5 0 0 1 0 17z" fill="currentColor" stroke="none" />
  </svg>
);
const IntegrationsIcon = () => (
  <svg {...svg}>
    <path d="M10 13a5 5 0 0 0 7.07 0l3-3a5 5 0 0 0-7.07-7.07l-1.5 1.5" />
    <path d="M14 11a5 5 0 0 0-7.07 0l-3 3a5 5 0 0 0 7.07 7.07l1.5-1.5" />
  </svg>
);

const SavesIcon = () => (
  <svg {...svg}>
    <path d="M12 3v12m0 0l-4-4m4 4l4-4" />
    <path d="M4 17v2a2 2 0 002 2h12a2 2 0 002-2v-2" />
  </svg>
);

const UpdatesIcon = () => (
  <svg {...svg}>
    <path d="M21 12a9 9 0 1 1-2.64-6.36" />
    <path d="M21 3v6h-6" />
  </svg>
);

const SECTIONS: { id: Section; label: string; icon: () => ReactElement; color: string }[] = [
  { id: "appearance", label: "Appearance", icon: AppearanceIcon, color: "#64a8ff" },
  { id: "integrations", label: "Integrations", icon: IntegrationsIcon, color: "#d58cff" },
  { id: "saves", label: "Saves", icon: SavesIcon, color: "#5be08a" },
  { id: "updates", label: "Updates", icon: UpdatesIcon, color: "#38d9f5" },
];

const MODES: { id: GlassMode; label: string; hint: string }[] = [
  { id: "full", label: "Full", hint: "Rim light, sheen, and blur" },
  { id: "simple", label: "Simple", hint: "Blur only. Lighter on weaker PCs" },
  { id: "off", label: "Off", hint: "Flat panels, no transparency" },
];

function Appearance() {
  const { settings, update } = useSettings();
  const off = settings.glass === "off";

  return (
    <>
      <h1>Appearance</h1>

      <section className="glass panel" aria-labelledby="glass-h">
        <div className="row">
          <div>
            <h2 id="glass-h">Glass effects</h2>
            <p className="hint">{MODES.find((m) => m.id === settings.glass)?.hint}</p>
          </div>
          <div className="seg" role="radiogroup" aria-labelledby="glass-h">
            {MODES.map((m) => (
              <button
                key={m.id}
                role="radio"
                aria-checked={settings.glass === m.id}
                className={settings.glass === m.id ? "on" : ""}
                onClick={() => update({ glass: m.id })}
              >
                {m.label}
              </button>
            ))}
          </div>
        </div>

        <label className="row">
          <div>
            <span className="label">Glass transparency</span>
            <p className="hint">How see-through panels are</p>
          </div>
          <input
            type="range"
            min={0}
            max={100}
            value={settings.transparency}
            disabled={off}
            onChange={(e) => update({ transparency: Number(e.target.value) })}
          />
        </label>

        <label className="row">
          <div>
            <span className="label">Blur</span>
            <p className="hint">Background blur behind glass</p>
          </div>
          <input
            type="range"
            min={0}
            max={40}
            value={settings.blur}
            disabled={off}
            onChange={(e) => update({ blur: Number(e.target.value) })}
          />
        </label>

        <div className="row last">
          <div>
            <span className="label" id="rm">Reduce motion</span>
            <p className="hint">Turns off animations, including the nav lens</p>
          </div>
          <button
            role="switch"
            aria-checked={settings.reduceMotion}
            aria-labelledby="rm"
            className="switch"
            onClick={() => update({ reduceMotion: !settings.reduceMotion })}
          >
            <i />
          </button>
        </div>
      </section>

      <h2 className="preview-title">Preview</h2>
      <div className="preview" aria-hidden="true">
        <span className="glass pill">Library</span>
        <span className="glass round" />
        <span className="glass pill wide-pill">Search games</span>
      </div>
    </>
  );
}

function Integrations() {
  const { settings, update } = useSettings();
  const [draft, setDraft] = useState(settings.sgdbKey);
  const [saved, setSaved] = useState(false);

  return (
    <>
      <h1>Integrations</h1>

      <section className="glass panel" aria-labelledby="sg-h">
        <div className="row last stack">
          <div>
            <h2 id="sg-h">SteamGridDB</h2>
            <p className="hint">
              Fetches covers, icons, heroes, and logos for your games. Create a free key at
              steamgriddb.com under your profile, Preferences, then API.
            </p>
          </div>
          <div className="key-row">
            <input
              className="glass field wide"
              type="password"
              autoComplete="off"
              spellCheck={false}
              placeholder="Paste your API key"
              aria-labelledby="sg-h"
              value={draft}
              onChange={(e) => {
                setDraft(e.target.value);
                setSaved(false);
              }}
            />
            <button
              className="glass pill"
              disabled={draft.trim() === settings.sgdbKey}
              onClick={() => {
                update({ sgdbKey: draft.trim() });
                setSaved(true);
              }}
            >
              Save
            </button>
            {settings.sgdbKey && (
              <button
                className="glass pill"
                onClick={() => {
                  update({ sgdbKey: "" });
                  setDraft("");
                  setSaved(false);
                }}
              >
                Remove
              </button>
            )}
          </div>
          <p className="hint" role="status">
            {saved
              ? "Saved. Artwork will start loading in the background."
              : settings.sgdbKey
              ? "A key is saved."
              : "No key saved."}
          </p>
        </div>
      </section>

      <IgdbCard />
    </>
  );
}

function IgdbCard() {
  const { settings, update } = useSettings();
  const [id, setId] = useState(settings.igdbClientId);
  const [secret, setSecret] = useState(settings.igdbClientSecret);
  const [status, setStatus] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const saved = settings.igdbClientId === id.trim() && settings.igdbClientSecret === secret.trim();

  const save = () => {
    update({ igdbClientId: id.trim(), igdbClientSecret: secret.trim() });
    setStatus("Saved. Games from every store will start loading.");
  };
  const test = async () => {
    const keys = igdbKeys({ igdbClientId: id, igdbClientSecret: secret });
    if (!keys) {
      setStatus("Enter both the Client ID and the Client Secret first.");
      return;
    }
    setBusy(true);
    setStatus("Checking...");
    try {
      await igdbCheck(keys);
      setStatus("Connected. IGDB accepted these credentials.");
    } catch (e) {
      setStatus(String(e instanceof Error ? e.message : e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="glass panel igdb-card" aria-labelledby="igdb-h">
      <div className="row last stack">
        <div>
          <h2 id="igdb-h">IGDB (games from every store)</h2>
          <p className="hint">
            Browse, search, and get artwork for games from Steam, Epic, GOG, and more. It is free: sign in at
            dev.twitch.tv/console, register an application (category: Application Integration, client type:
            Confidential), then copy its Client ID and generate a Client Secret. IGDB has covers, artwork, and
            screenshots; logos and icons still come from Steam and SteamGridDB.
          </p>
        </div>
        <div className="key-row">
          <input
            className="glass field wide"
            placeholder="Client ID"
            aria-label="IGDB Client ID"
            spellCheck={false}
            autoComplete="off"
            value={id}
            onChange={(e) => setId(e.target.value)}
          />
          <input
            className="glass field wide"
            type="password"
            placeholder="Client Secret"
            aria-label="IGDB Client Secret"
            spellCheck={false}
            autoComplete="off"
            value={secret}
            onChange={(e) => setSecret(e.target.value)}
          />
        </div>
        <div className="key-row">
          <button className="glass pill" onClick={save} disabled={saved}>Save</button>
          <button className="glass pill" onClick={test} disabled={busy}>Test connection</button>
          {(settings.igdbClientId || settings.igdbClientSecret) && (
            <button
              className="glass pill"
              onClick={() => {
                update({ igdbClientId: "", igdbClientSecret: "" });
                setId("");
                setSecret("");
                setStatus("Removed.");
              }}
            >
              Remove
            </button>
          )}
        </div>
        <p className="hint" role="status">{status ?? (igdbKeys(settings) ? "Credentials are saved." : "Not connected.")}</p>
        <p className="hint">Game data from IGDB.com. Credentials are kept on this PC only.</p>
      </div>
    </section>
  );
}

function SavesSettings() {
  const [status, setStatus] = useState<SavesStatus | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = (job: () => Promise<SavesStatus>) => {
    setError(null);
    job()
      .then(setStatus)
      .catch((e) => setError(String(e instanceof Error ? e.message : e)));
  };
  useEffect(() => load(savesStatus), []);

  return (
    <>
      <h1>Saves</h1>
      <section className="glass panel" aria-labelledby="saves-set-h">
        <div className="row last stack">
          <div>
            <h2 id="saves-set-h">Game save backups</h2>
            <p className="hint">
              Cinder backs up and restores your game saves with Ludusavi, a free tool that knows where thousands of games
              keep their saves. Choose a backup folder inside OneDrive, Dropbox, or Google Drive and your saves follow
              you to other PCs: install the same games there, point Cinder at the same folder, and press Restore on
              each game.
            </p>
          </div>

          <div className="row-block">
            <span className="label">Backup folder</span>
            <div className="key-row">
              <span className="path-inline grow">{status?.dir ?? "..."}</span>
              <button className="glass pill" onClick={() => load(savesPickDir)}>Change folder</button>
            </div>
          </div>

          <div className="row-block">
            <span className="label">Ludusavi</span>
            <p className="hint" role="status">
              {status
                ? status.installed
                  ? `Found: ${status.version ?? "Ludusavi"} (${status.toolPath})`
                  : "Not found on this PC."
                : "Checking..."}
            </p>
            {status && !status.installed && (
              <p className="hint">
                Install it free (for example: <code>winget install mtkennerly.ludusavi</code>, or download it from
                github.com/mtkennerly/ludusavi), then press Find again.
              </p>
            )}
            <div className="key-row">
              <button className="glass pill" onClick={() => load(savesStatus)}>Find again</button>
              <button className="glass pill" onClick={() => load(savesPickTool)}>Choose ludusavi.exe</button>
            </div>
          </div>

          {error && <p className="error" role="alert">{error}</p>}
          <p className="hint">
            Limits: some games keep progress on a server, and those cannot be saved here. If a game also uses Steam
            Cloud, restore with care. The first backup downloads Ludusavi's game list, so it needs the internet.
          </p>
        </div>
      </section>
    </>
  );
}

function formatBytes(n: number): string {
  if (n < 1024 * 1024) return `${Math.max(1, Math.round(n / 1024))} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

function UpdatesSettings() {
  const { settings, update } = useSettings();
  const { status, info, progress, busy, error, check, install } = useUpdates();

  const pct =
    progress && progress.total && progress.total > 0
      ? Math.min(100, Math.round((progress.downloaded / progress.total) * 100))
      : null;

  const isAvailable = info?.status === "available";
  const isUpToDate = info?.status === "up_to_date";

  const headline =
    busy === "install"
      ? "Downloading update..."
      : busy === "check"
      ? "Checking for updates..."
      : isAvailable
      ? `Cinder v${info.version} is available`
      : isUpToDate
      ? "Cinder is up to date"
      : status?.configured
      ? "Ready to check for updates"
      : "Update feed not configured yet";

  const subline =
    busy === "install"
      ? pct !== null
        ? `${pct}% · ${formatBytes(progress!.downloaded)} of ${formatBytes(progress!.total!)}`
        : `${progress ? formatBytes(progress.downloaded) : "0 KB"} downloaded`
      : isAvailable && info.date
      ? `Version v${info.version} · Released ${info.date}`
      : status
      ? `Installed version v${status.currentVersion}`
      : "Checking installed version...";

  return (
    <>
      <h1>Updates</h1>

      <section className="glass panel upd-hero" aria-labelledby="upd-h">
        <div className="upd-hero-main">
          <div className="upd-icon" aria-hidden="true">
            <UpdatesIcon />
          </div>
          <div className="upd-meta">
            <h2 id="upd-h">{headline}</h2>
            <p className={"hint" + (isUpToDate ? " ok" : "")} role="status">
              {subline}
            </p>
          </div>
        </div>
        <div className="upd-hero-actions">
          {isAvailable ? (
            <button className="glass pill primary" disabled={busy !== null} onClick={install}>
              Update Now
            </button>
          ) : (
            <button
              className="glass pill"
              disabled={busy !== null || !status?.configured}
              onClick={check}
            >
              {busy === "check" ? "Checking..." : "Check Now"}
            </button>
          )}
        </div>
      </section>

      {busy === "install" && (
        <section className="glass panel upd-progress-card">
          <div
            className="update-bar"
            role="progressbar"
            aria-valuenow={pct ?? undefined}
            aria-valuemin={0}
            aria-valuemax={100}
          >
            <i style={{ width: `${pct ?? 18}%` }} />
          </div>
        </section>
      )}

      {isAvailable && info.notes && (
        <section className="glass panel upd-notes-card" aria-label="Release notes">
          <h2>What’s new in v{info.version}</h2>
          <pre className="update-notes">{info.notes}</pre>
        </section>
      )}

      <section className="glass panel upd-prefs" aria-label="Update preferences">
        <div className="row">
          <div>
            <span className="label" id="auto-upd">Automatic updates</span>
            <p className="hint">Check quietly on startup and show a glass notification banner</p>
          </div>
          <button
            role="switch"
            aria-checked={settings.autoCheckUpdates}
            aria-labelledby="auto-upd"
            className="switch"
            onClick={() => update({ autoCheckUpdates: !settings.autoCheckUpdates })}
          >
            <i />
          </button>
        </div>

        <div className="row last">
          <div>
            <span className="label">Signed release channel</span>
            <p className="hint">
              {status?.configured
                ? `Connected to ${status.endpoint}`
                : "Set plugins.updater.pubkey and an HTTPS latest.json URL in src-tauri/tauri.conf.json"}
            </p>
          </div>
          <span className={"upd-state" + (status?.configured ? " on" : "")}>
            <i aria-hidden="true" />
            {status?.configured ? "Verified" : "Setup needed"}
          </span>
        </div>
      </section>

      {error && <p className="error" role="alert">{error}</p>}
    </>
  );
}

export default function Settings({ initialSection }: { initialSection?: Section }) {
  const [section, setSection] = useState<Section>(initialSection ?? "appearance");
  const { hasUpdate } = useUpdates();

  useEffect(() => {
    if (initialSection) setSection(initialSection);
  }, [initialSection]);

  return (
    <div className="page-pad settings-shell">
      <nav className="glass settings-nav" aria-label="Settings sections">
        {SECTIONS.map((s) => (
          <button
            key={s.id}
            className={"snav" + (section === s.id ? " on" : "")}
            aria-current={section === s.id ? "page" : undefined}
            onClick={() => setSection(s.id)}
          >
            <span className="ico" style={{ color: s.color }}>
              <s.icon />
            </span>
            <span className="snav-label">{s.label}</span>
            {s.id === "updates" && hasUpdate && (
              <i className="snav-dot" aria-label="Update available" />
            )}
          </button>
        ))}
      </nav>

      <div className="settings-content">
        {section === "appearance" ? (
          <Appearance />
        ) : section === "integrations" ? (
          <Integrations />
        ) : section === "saves" ? (
          <SavesSettings />
        ) : (
          <UpdatesSettings />
        )}
      </div>
    </div>
  );
}
