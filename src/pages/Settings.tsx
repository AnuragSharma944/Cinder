import { useEffect, useState, type ReactElement } from "react";
import { clearIntegrationCache } from "../lib/api";
import { clearSteamAssetsCache } from "../lib/steamAssets";
import {
  googleSaveClient,
  googleSignIn,
  googleSignOut,
  googleStatus,
  type GoogleStatus,
} from "../lib/google";
import { igdbCheck, igdbKeys, openStoreLink } from "../lib/igdb";
import { rawgCheck, rawgKey } from "../lib/rawg";
import { savesPickDir, savesPickTool, savesStatus, type SavesStatus } from "../lib/saves";
import {
  pickPreferredUri,
  sourcesAdd,
  sourcesList,
  sourcesRefresh,
  sourcesRemove,
  sourcesSearch,
  sourcesToggle,
  type DownloadSource,
  type SourceEntry,
} from "../lib/sources";
import { useDownloads } from "../downloads";
import { useLibrary } from "../library";
import { useProfile } from "../profile";
import { useSocial } from "../social";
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

const AccountIcon = () => (
  <svg {...svg}>
    <circle cx="12" cy="8.5" r="4" />
    <path d="M5 20a7 7 0 0 1 14 0" />
  </svg>
);

const SourcesIcon = () => (
  <svg {...svg}>
    <path d="M4 11a9 9 0 0 1 9 9" />
    <path d="M4 4a16 16 0 0 1 16 16" />
    <circle cx="5" cy="19" r="1" fill="currentColor" stroke="none" />
  </svg>
);

const IS_DEV = import.meta.env.DEV;

const SECTIONS: { id: Section; label: string; icon: () => ReactElement; color: string }[] = [
  { id: "appearance", label: "Appearance", icon: AppearanceIcon, color: "#64a8ff" },
  ...(IS_DEV ? [{ id: "integrations" as Section, label: "Integrations", icon: IntegrationsIcon, color: "#d58cff" }] : []),
  { id: "sources", label: "Sources", icon: SourcesIcon, color: "#ffb84d" },
  { id: "saves", label: "Saves", icon: SavesIcon, color: "#5be08a" },
  { id: "account", label: "Account", icon: AccountIcon, color: "#7a8cff" },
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
  const { refreshArt } = useLibrary();
  const [draft, setDraft] = useState(settings.sgdbKey);
  const [saved, setSaved] = useState(false);
  const [status, setStatus] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  const refresh = async () => {
    setRefreshing(true);
    try {
      const n = await clearIntegrationCache("sgdb");
      refreshArt("sgdb");
      setStatus(`Cleared ${n} cached artwork items. Refreshing covers, heroes, logos, and icons...`);
    } catch (e) {
      setStatus(String(e instanceof Error ? e.message : e));
    } finally {
      setRefreshing(false);
    }
  };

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
                setStatus(null);
              }}
            />
            <button
              className="glass pill"
              disabled={draft.trim() === settings.sgdbKey}
              onClick={() => {
                update({ sgdbKey: draft.trim() });
                setSaved(true);
                setStatus(null);
              }}
            >
              Save
            </button>
            <button className="glass pill" disabled={refreshing} onClick={refresh}>
              {refreshing ? "Refreshing..." : "Refresh artwork"}
            </button>
            {settings.sgdbKey && (
              <button
                className="glass pill"
                onClick={() => {
                  update({ sgdbKey: "" });
                  setDraft("");
                  setSaved(false);
                  setStatus(null);
                }}
              >
                Remove
              </button>
            )}
          </div>
          <p className="hint" role="status">
            {status ??
              (saved
                ? "Saved. Artwork will start loading in the background."
                : settings.sgdbKey
                ? "Using your personal key."
                : "Using built-in Cinder Cloud (no key needed).")}
          </p>
        </div>
      </section>

      <RawgCard />
      <IgdbCard />
    </>
  );
}

function RawgCard() {
  const { settings, update } = useSettings();
  const [draft, setDraft] = useState(settings.rawgKey);
  const [status, setStatus] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const saved = settings.rawgKey === draft.trim();

  const save = () => {
    update({ rawgKey: draft.trim() });
    setStatus("Saved. Catalogue and search will now use RAWG.");
  };
  const test = async () => {
    const key = draft.trim();
    if (!key) {
      setStatus("Enter your RAWG API key first.");
      return;
    }
    setBusy(true);
    setStatus("Checking...");
    try {
      await rawgCheck(key);
      setStatus("Connected. RAWG accepted this API key.");
    } catch (e) {
      setStatus(String(e instanceof Error ? e.message : e));
    } finally {
      setBusy(false);
    }
  };
  const refresh = async () => {
    setBusy(true);
    try {
      const n = await clearIntegrationCache("rawg");
      setStatus(`Cleared ${n} cached RAWG items. Open Catalogue or a game page to refresh.`);
    } catch (e) {
      setStatus(String(e instanceof Error ? e.message : e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="glass panel igdb-card" aria-labelledby="rawg-h">
      <div className="row last stack">
        <div>
          <h2 id="rawg-h">RAWG (games from every store)</h2>
          <p className="hint">
            Recommended quick setup — no Twitch 2FA required. Get a free API key at rawg.io/apidocs to browse,
            search, and view details for games across Steam, Epic, GOG, and more. Free tier includes 20,000
            requests/month; Cinder caches lists and game pages locally to save quota.
          </p>
        </div>
        <div className="key-row">
          <input
            className="glass field wide"
            type="password"
            placeholder="Paste your RAWG API key"
            aria-labelledby="rawg-h"
            spellCheck={false}
            autoComplete="off"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
          />
          <button className="glass pill" onClick={save} disabled={saved}>Save</button>
          <button className="glass pill" onClick={test} disabled={busy}>Test connection</button>
          <button className="glass pill" onClick={refresh} disabled={busy}>Refresh data</button>
          {settings.rawgKey && (
            <button
              className="glass pill"
              onClick={() => {
                update({ rawgKey: "" });
                setDraft("");
                setStatus("Removed.");
              }}
            >
              Remove
            </button>
          )}
        </div>
        <p className="hint" role="status">
          {status ?? (rawgKey(settings) ? "Using your personal API key." : "Using built-in Cinder Cloud (no key needed).")}
        </p>
        <p className="hint">
          Game data from{" "}
          <button className="credit-link" onClick={() => openStoreLink("https://rawg.io")}>
            RAWG.io
          </button>
          . Key is kept on this PC only.
        </p>
      </div>
    </section>
  );
}

function IgdbCard() {
  const { settings, update } = useSettings();
  const { refreshArt } = useLibrary();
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
  const refresh = async () => {
    setBusy(true);
    try {
      const n = await clearIntegrationCache("igdb");
      refreshArt("igdb");
      setStatus(`Cleared ${n} cached IGDB items. Refreshing artwork and catalogue data...`);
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
          <button className="glass pill" onClick={refresh} disabled={busy}>Refresh artwork</button>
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
        <p className="hint" role="status">{status ?? (igdbKeys(settings) ? "Using your personal credentials." : "Using built-in Cinder Cloud (no key needed).")}</p>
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
              Cinder includes a built-in save engine so backups work out of the box with no extra install.
              Sign in under Account to sync your saves to your own Google Drive, or pick any local folder below.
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
            <span className="label">Save engine</span>
            <p className={"hint" + (status?.installed ? " ok" : "")} role="status">
              {status
                ? status.installed
                  ? `Built-in engine ready (${status.version ?? "OK"})`
                  : "Save engine not found in this build."
                : "Checking..."}
            </p>
            {IS_DEV && (
              <div className="key-row">
                <button className="glass pill" onClick={() => load(savesStatus)}>Recheck</button>
                <button className="glass pill" onClick={() => load(savesPickTool)}>Use custom engine</button>
              </div>
            )}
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

function AccountSettings() {
  const { reload: reloadProfile } = useProfile();
  const { reload: reloadLibrary } = useLibrary();
  const { refresh: refreshSocial } = useSocial();
  const [status, setStatus] = useState<GoogleStatus | null>(null);
  const [clientId, setClientId] = useState("");
  const [clientSecret, setClientSecret] = useState("");
  const [busy, setBusy] = useState<"save" | "signin" | "signout" | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    googleStatus()
      .then((s) => {
        setStatus(s);
        setClientId(s.clientId);
      })
      .catch((e) => setError(String(e instanceof Error ? e.message : e)));
  }, []);

  const saveClient = async () => {
    setError(null);
    setMessage(null);
    setBusy("save");
    try {
      const s = await googleSaveClient(clientId, clientSecret);
      setStatus(s);
      setClientSecret("");
      setMessage(s.configured ? "OAuth client saved. Refresh token will be stored in Windows Credential Manager." : "OAuth client cleared.");
    } catch (e) {
      setError(String(e instanceof Error ? e.message : e));
    } finally {
      setBusy(null);
    }
  };

  const signIn = async () => {
    setError(null);
    setMessage("Finish signing in in your browser...");
    setBusy("signin");
    try {
      const s = await googleSignIn();
      setStatus(s);
      await reloadProfile();
      await reloadLibrary();
      await refreshSocial(true);
      setMessage("Connected to Google. Your default name and avatar are synced (editable in Profile).");
    } catch (e) {
      setMessage(null);
      setError(String(e instanceof Error ? e.message : e));
    } finally {
      setBusy(null);
    }
  };

  const signOut = async () => {
    setError(null);
    setMessage(null);
    setBusy("signout");
    try {
      const s = await googleSignOut();
      setStatus(s);
      await reloadProfile();
      await reloadLibrary();
      await refreshSocial(false);
      setMessage("Signed out. Your profile was saved for this account and cleared locally.");
    } catch (e) {
      setError(String(e instanceof Error ? e.message : e));
    } finally {
      setBusy(null);
    }
  };

  return (
    <>
      <h1>Account</h1>

      <section className="glass panel upd-hero" aria-labelledby="acct-h">
        <div className="upd-hero-main">
          {status?.signedIn && status.picture ? (
            <img className="acct-avatar" src={status.picture} alt="" referrerPolicy="no-referrer" />
          ) : (
            <div className="upd-icon" style={{ color: "#7a8cff" }} aria-hidden="true">
              <AccountIcon />
            </div>
          )}
          <div className="upd-meta">
            <h2 id="acct-h">
              {status?.signedIn
                ? status.name || status.email || "Google Account"
                : "Google Drive Save Sync"}
            </h2>
            <p className={"hint" + (status?.signedIn ? " ok" : "")} role="status">
              {status?.signedIn
                ? status.email ?? "Connected"
                : status?.configured
                ? "Ready to sign in using your system browser"
                : IS_DEV
                ? "Add your Google Desktop OAuth Client ID below to sign in"
                : "Google Sign-In is temporarily unavailable"}
            </p>
          </div>
        </div>
        <div className="upd-hero-actions">
          {status?.signedIn ? (
            <button className="glass pill" disabled={busy !== null} onClick={signOut}>
              {busy === "signout" ? "Signing out..." : "Sign out"}
            </button>
          ) : (
            <button
              className="glass pill primary"
              disabled={busy !== null || !status?.configured}
              onClick={signIn}
            >
              {busy === "signin" ? "Waiting..." : "Sign in with Google"}
            </button>
          )}
        </div>
      </section>

      {!IS_DEV && message && <p className="hint ok" role="status" style={{ marginTop: 12 }}>{message}</p>}
      {!IS_DEV && error && <p className="error" role="alert" style={{ marginTop: 12 }}>{error}</p>}

      {status?.signedIn && (
        <section className="glass panel upd-prefs" aria-label="Privacy note">
          <div className="row last">
            <div>
              <span className="label">Data stays in your Google Drive</span>
              <p className="hint">
                Cinder uses the limited <code>drive.file</code> scope, so it can only access save files it
                creates inside your own Drive. Open any game page to back up or restore your saves.
              </p>
            </div>
            <span className="upd-state on">
              <i aria-hidden="true" />
              Connected
            </span>
          </div>
        </section>
      )}

      {IS_DEV && (
        <section className="glass panel upd-prefs" aria-labelledby="oauth-h">
          <div className="row last stack">
            <div>
              <h2 id="oauth-h">Google Desktop OAuth setup</h2>
              <p className="hint">
                One-time setup in Google Cloud Console: create a project, enable the Google Drive API, configure
                the OAuth consent screen (scope <code>drive.file</code>), and create a <strong>Desktop app</strong>{" "}
                OAuth Client ID. Your session token is stored securely in Windows Credential Manager (never in
                plain text).
              </p>
            </div>
            <div className="key-row">
              <input
                className="glass field wide"
                placeholder="Client ID (....apps.googleusercontent.com)"
                aria-label="Google OAuth Client ID"
                spellCheck={false}
                autoComplete="off"
                value={clientId}
                onChange={(e) => setClientId(e.target.value)}
              />
              <input
                className="glass field wide"
                type="password"
                placeholder={status?.hasSecret ? "Client Secret saved" : "Client Secret"}
                aria-label="Google OAuth Client Secret"
                spellCheck={false}
                autoComplete="off"
                value={clientSecret}
                onChange={(e) => setClientSecret(e.target.value)}
              />
            </div>
            <div className="key-row">
              <button className="glass pill" disabled={busy !== null} onClick={saveClient}>
                {busy === "save" ? "Saving..." : "Save OAuth client"}
              </button>
            </div>
            {message && <p className="hint ok" role="status">{message}</p>}
            {error && <p className="error" role="alert">{error}</p>}
          </div>
        </section>
      )}
    </>
  );
}

function UpdatesSettings() {
  const { settings, update } = useSettings();
  const { status, info, progress, busy, error, check, install } = useUpdates();
  const [reloading, setReloading] = useState(false);

  const reloadApp = async () => {
    if (reloading) return;
    setReloading(true);
    clearSteamAssetsCache();
    await Promise.allSettled([
      clearIntegrationCache("sgdb"),
      clearIntegrationCache("rawg"),
      clearIntegrationCache("igdb"),
    ]);
    window.location.reload();
  };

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

        <div className="row">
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

        <div className="row last">
          <div>
            <span className="label">Reload app</span>
            <p className="hint">Refresh cached artworks and replay the startup animation</p>
          </div>
          <button className="glass pill" disabled={reloading} onClick={reloadApp}>
            {reloading ? "Reloading..." : "Reload App"}
          </button>
        </div>
      </section>

      {error && <p className="error" role="alert">{error}</p>}
    </>
  );
}

function SourcesSettings() {
  const { addUri } = useDownloads();
  const [sources, setSources] = useState<DownloadSource[]>([]);
  const [urlDraft, setUrlDraft] = useState("");
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<SourceEntry[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadSources = async () => {
    try {
      setSources(await sourcesList());
    } catch (e) {
      setError(String(e instanceof Error ? e.message : e));
    }
  };

  useEffect(() => {
    void loadSources();
  }, []);

  useEffect(() => {
    if (sources.length === 0 || query.trim().length < 2) {
      setResults([]);
      return;
    }
    const t = window.setTimeout(() => {
      sourcesSearch(query)
        .then(setResults)
        .catch(() => setResults([]));
    }, 150);
    return () => window.clearTimeout(t);
  }, [query, sources]);

  const onAdd = async () => {
    const trimmed = urlDraft.trim();
    if (!trimmed) return;
    setBusy("add");
    setError(null);
    setMessage(null);
    try {
      const added = await sourcesAdd(trimmed);
      setSources((prev) => [...prev, added]);
      setUrlDraft("");
      setMessage(`Added "${added.name}" (${added.itemCount} items).`);
    } catch (e) {
      setError(String(e instanceof Error ? e.message : e));
    } finally {
      setBusy(null);
    }
  };

  const onRefresh = async (id: string) => {
    setBusy(`ref:${id}`);
    setError(null);
    setMessage(null);
    try {
      const updated = await sourcesRefresh(id);
      setSources((prev) => prev.map((s) => (s.id === id ? updated : s)));
      setMessage(`Refreshed "${updated.name}" (${updated.itemCount} items).`);
    } catch (e) {
      setError(String(e instanceof Error ? e.message : e));
      await loadSources();
    } finally {
      setBusy(null);
    }
  };

  const onToggle = async (s: DownloadSource) => {
    setError(null);
    try {
      setSources(await sourcesToggle(s.id, !s.enabled));
    } catch (e) {
      setError(String(e instanceof Error ? e.message : e));
    }
  };

  const onRemove = async (id: string) => {
    setBusy(`rem:${id}`);
    setError(null);
    try {
      setSources(await sourcesRemove(id));
    } catch (e) {
      setError(String(e instanceof Error ? e.message : e));
    } finally {
      setBusy(null);
    }
  };

  const onDownload = async (entry: SourceEntry) => {
    const uri = pickPreferredUri(entry.uris);
    if (!uri) return;
    setError(null);
    const ok = await addUri(uri);
    if (ok) {
      setMessage(`Sent "${entry.title}" to Downloads.`);
    }
  };

  return (
    <>
      <h1>Sources</h1>

      <section className="glass panel" aria-labelledby="src-add-h">
        <div className="row last stack">
          <div>
            <h2 id="src-add-h">Add a custom download source</h2>
            <p className="hint">
              Paste your own <code>https://</code> JSON feed URL (open-source games, patches, mods, or personal links).
              Cinder includes no built-in sources.
            </p>
          </div>
          <div className="key-row">
            <input
              className="glass field wide"
              type="url"
              spellCheck={false}
              autoComplete="off"
              placeholder="https://example.com/feed.json"
              value={urlDraft}
              onChange={(e) => {
                setUrlDraft(e.target.value);
                if (error) setError(null);
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter") void onAdd();
              }}
            />
            <button
              className="glass pill primary"
              disabled={busy !== null || !urlDraft.trim()}
              onClick={() => void onAdd()}
            >
              {busy === "add" ? "Adding…" : "Add Source"}
            </button>
          </div>
          <p className="hint">
            Expected format: <code>{`{ "name": "My Feed", "downloads": [{ "title": "...", "uris": ["https://..." | "magnet:?..."], "fileSize": "1.2 GB" }] }`}</code>
          </p>
          {message && <p className="hint ok" role="status">{message}</p>}
          {error && <p className="error" role="alert">{error}</p>}
        </div>
      </section>

      <section className="glass panel" aria-labelledby="src-list-h" style={{ marginTop: 18 }}>
        {sources.length === 0 ? (
          <div className="row last">
            <div>
              <h2 id="src-list-h">Your sources</h2>
              <p className="hint">No custom sources added yet.</p>
            </div>
          </div>
        ) : (
          sources.map((s, idx) => (
            <div key={s.id} className={"row" + (idx === sources.length - 1 ? " last" : "")}>
              <div style={{ minWidth: 0, flex: 1 }}>
                <h2>{s.name}</h2>
                <p className="hint" style={{ wordBreak: "break-all" }}>
                  {s.itemCount} items · {s.url}
                </p>
                {s.lastError && <p className="error">{s.lastError}</p>}
              </div>
              <div className="key-row" style={{ flexWrap: "nowrap", flexShrink: 0 }}>
                <button
                  role="switch"
                  aria-checked={s.enabled}
                  aria-label={`Toggle ${s.name}`}
                  className="switch"
                  onClick={() => void onToggle(s)}
                >
                  <i />
                </button>
                <button
                  className="glass pill"
                  disabled={busy === `ref:${s.id}`}
                  onClick={() => void onRefresh(s.id)}
                >
                  {busy === `ref:${s.id}` ? "Refreshing…" : "Refresh"}
                </button>
                <button
                  className="glass pill"
                  disabled={busy === `rem:${s.id}`}
                  onClick={() => void onRemove(s.id)}
                >
                  Remove
                </button>
              </div>
            </div>
          ))
        )}
      </section>

      {sources.length > 0 && (
        <section className="glass panel" aria-labelledby="src-browse-h" style={{ marginTop: 18 }}>
          <div className="row stack" style={{ borderBottom: results.length > 0 ? undefined : 0 }}>
            <div>
              <h2 id="src-browse-h">Browse your sources</h2>
              <p className="hint">Search items from your enabled feeds and send them to Downloads.</p>
            </div>
            <input
              className="glass field wide"
              type="search"
              placeholder="Search titles in your sources…"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
            {query.trim().length < 2 && (
              <p className="hint">Type at least 2 characters to search your enabled sources.</p>
            )}
          </div>
          {results.map((entry, i) => (
            <div
              key={`${entry.sourceId}-${entry.title}-${i}`}
              className={"row" + (i === results.length - 1 ? " last" : "")}
            >
              <div style={{ minWidth: 0, flex: 1 }}>
                <h2>{entry.title}</h2>
                <p className="hint">
                  {entry.sourceName}
                  {entry.fileSize ? ` · ${entry.fileSize}` : ""}
                  {entry.uploadDate ? ` · ${entry.uploadDate}` : ""}
                </p>
              </div>
              <button className="glass pill primary" onClick={() => void onDownload(entry)}>
                Download
              </button>
            </div>
          ))}
        </section>
      )}
    </>
  );
}

export default function Settings({ initialSection }: { initialSection?: Section }) {
  const safeSection = (s?: Section): Section =>
    !IS_DEV && s === "integrations" ? "appearance" : s ?? "appearance";
  const [section, setSection] = useState<Section>(safeSection(initialSection));
  const { hasUpdate } = useUpdates();

  useEffect(() => {
    if (initialSection) setSection(safeSection(initialSection));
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
        ) : section === "integrations" && IS_DEV ? (
          <Integrations />
        ) : section === "sources" ? (
          <SourcesSettings />
        ) : section === "saves" ? (
          <SavesSettings />
        ) : section === "account" ? (
          <AccountSettings />
        ) : (
          <UpdatesSettings />
        )}
      </div>
    </div>
  );
}
