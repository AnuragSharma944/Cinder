import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  socialRemoveFriend,
  socialRespondRequest,
  socialSearchUser,
  socialSendRequest,
  type SocialUser,
} from "../lib/social";
import { useSocial } from "../social";

function MiniAvatar({
  name,
  avatar,
  color,
  size = 40,
}: {
  name: string;
  avatar?: string | null;
  color: string;
  size?: number;
}) {
  if (avatar) {
    return (
      <span className="avatar" style={{ width: size, height: size, background: color }}>
        <img className="avatar-img" src={avatar} alt="" referrerPolicy="no-referrer" />
      </span>
    );
  }
  const initial = (name.trim()[0] ?? "P").toUpperCase();
  return (
    <span
      className="avatar"
      style={{ width: size, height: size, background: color, fontSize: Math.round(size * 0.42) }}
    >
      {initial}
    </span>
  );
}

export default function FriendsDrawer({
  open,
  onClose,
  onOpenFriend,
  onOpenFull,
  onGoAccount,
}: {
  open: boolean;
  onClose: () => void;
  onOpenFriend: (uid: string) => void;
  onOpenFull: () => void;
  onGoAccount: () => void;
}) {
  const { signedIn, overview, loading, error, refresh, setUsernameModalOpen } = useSocial();
  const ref = useRef<HTMLDivElement>(null);
  const [rendered, setRendered] = useState(open);
  const [closing, setClosing] = useState(false);
  const [query, setQuery] = useState("");
  const [found, setFound] = useState<SocialUser | null>(null);
  const [searched, setSearched] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setRendered(true);
      setClosing(false);
      if (signedIn) void refresh(false);
    } else if (rendered) {
      setClosing(true);
      const t = window.setTimeout(() => {
        setRendered(false);
        setClosing(false);
      }, 280);
      return () => window.clearTimeout(t);
    }
  }, [open, rendered, signedIn, refresh]);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) {
        const btn = (e.target as HTMLElement)?.closest?.(".friends");
        if (!btn) onClose();
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("mousedown", onDown);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("mousedown", onDown);
      window.removeEventListener("keydown", onKey);
    };
  }, [open, onClose]);

  const search = async () => {
    const term = query.trim().replace(/^@/, "");
    if (term.length < 3) {
      setMsg("Enter at least 3 characters.");
      return;
    }
    setBusy("search");
    setMsg(null);
    setSearched(false);
    try {
      const hit = await socialSearchUser(term);
      setFound(hit);
      setSearched(true);
    } catch (e) {
      setMsg(String(e instanceof Error ? e.message : e));
    } finally {
      setBusy(null);
    }
  };

  const addFriend = async (uid: string) => {
    setBusy(uid);
    setMsg(null);
    try {
      await socialSendRequest(uid);
      setMsg("Friend request sent.");
      setFound((f) => (f ? { ...f, relation: "outgoing" } : null));
      await refresh(false);
    } catch (e) {
      setMsg(String(e instanceof Error ? e.message : e));
    } finally {
      setBusy(null);
    }
  };

  const respond = async (fromUid: string, accept: boolean) => {
    setBusy(fromUid);
    setMsg(null);
    try {
      await socialRespondRequest(fromUid, accept);
      await refresh(false);
      if (found && found.uid === fromUid) {
        setFound({ ...found, relation: accept ? "friend" : "none" });
      }
    } catch (e) {
      setMsg(String(e instanceof Error ? e.message : e));
    } finally {
      setBusy(null);
    }
  };

  const remove = async (uid: string) => {
    setBusy(uid);
    try {
      await socialRemoveFriend(uid);
      await refresh(false);
    } catch (e) {
      setMsg(String(e instanceof Error ? e.message : e));
    } finally {
      setBusy(null);
    }
  };

  const me = overview?.me;
  if (!rendered) return null;

  return (
    <>
      {createPortal(
        <div
          className={"notif-scrim" + (closing ? " closing" : "")}
          aria-hidden="true"
          onClick={onClose}
        />,
        document.body
      )}
      <aside
        ref={ref}
        className={"friends-pop" + (closing ? " closing" : "")}
        role="dialog"
        aria-label="Friends"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="drawer-head">
          <h2>Friends</h2>
          <div className="drawer-head-actions">
            <button
              className="glass pill fr-mini-btn"
              onClick={() => {
                onClose();
                onOpenFull();
              }}
            >
              Full page
            </button>
            <button className="upd-toast-close" aria-label="Close friends" onClick={onClose}>
              &times;
            </button>
          </div>
        </div>

        {!signedIn ? (
          <div className="drawer-empty">
            <p className="hint">
              Sign in with Google to claim your unique <code>@username</code>, add friends, and share
              your playtime, favorite games, and activity.
            </p>
            <button
              className="glass pill primary"
              onClick={() => {
                onClose();
                onGoAccount();
              }}
            >
              Go to Account
            </button>
          </div>
        ) : (
          <div className="drawer-body">
            {me && (
              <div className="fr-me">
                <MiniAvatar name={me.displayName} avatar={me.avatar} color={me.accentColor} size={42} />
                <div className="fr-me-meta">
                  <strong>{me.displayName}</strong>
                  <span>@{me.username}</span>
                </div>
                {!me.usernameLocked ? (
                  <button
                    className="glass pill fr-mini-btn"
                    onClick={() => setUsernameModalOpen(true)}
                  >
                    Set username
                  </button>
                ) : (
                  <span className="fr-lock" title="Username locked">Locked</span>
                )}
              </div>
            )}

            <div className="fr-search">
              <input
                className="glass field full"
                placeholder="Search @username"
                spellCheck={false}
                autoComplete="off"
                value={query}
                onChange={(e) => {
                  setQuery(e.target.value);
                  setSearched(false);
                }}
                onKeyDown={(e) => e.key === "Enter" && void search()}
              />
              <button className="glass pill fr-mini-btn" disabled={busy === "search"} onClick={() => void search()}>
                {busy === "search" ? "..." : "Find"}
              </button>
            </div>

            {msg && <p className="hint">{msg}</p>}
            {error && <p className="error">{error}</p>}

            {searched && !found && <p className="hint">No user found with that username.</p>}
            {found && (
              <div className="fr-row found">
                <MiniAvatar name={found.displayName} avatar={found.avatar} color={found.accentColor} />
                <div className="fr-meta">
                  <strong>{found.displayName}</strong>
                  <span>@{found.username}</span>
                </div>
                {found.relation === "self" ? (
                  <span className="fr-chip">You</span>
                ) : found.relation === "friend" ? (
                  <button
                    className="glass pill fr-mini-btn"
                    onClick={() => {
                      onClose();
                      onOpenFriend(found.uid);
                    }}
                  >
                    View
                  </button>
                ) : found.relation === "outgoing" ? (
                  <span className="fr-chip">Pending</span>
                ) : found.relation === "incoming" ? (
                  <button className="glass pill primary fr-mini-btn" disabled={busy === found.uid} onClick={() => void respond(found.uid, true)}>
                    Accept
                  </button>
                ) : (
                  <button className="glass pill primary fr-mini-btn" disabled={busy === found.uid} onClick={() => void addFriend(found.uid)}>
                    Add
                  </button>
                )}
              </div>
            )}

            {(overview?.incoming.length ?? 0) > 0 && (
              <section className="fr-sec">
                <h3>Requests ({overview!.incoming.length})</h3>
                {overview!.incoming.map((u) => (
                  <div className="fr-row" key={u.uid}>
                    <MiniAvatar name={u.displayName} avatar={u.avatar} color={u.accentColor} />
                    <div className="fr-meta">
                      <strong>{u.displayName}</strong>
                      <span>@{u.username}</span>
                    </div>
                    <div className="fr-actions">
                      <button
                        className="glass pill primary fr-mini-btn"
                        disabled={busy === u.uid}
                        onClick={() => void respond(u.uid, true)}
                      >
                        Accept
                      </button>
                      <button
                        className="glass pill fr-mini-btn"
                        disabled={busy === u.uid}
                        onClick={() => void respond(u.uid, false)}
                      >
                        &times;
                      </button>
                    </div>
                  </div>
                ))}
              </section>
            )}

            <section className="fr-sec">
              <div className="fr-sec-head">
                <h3>Friends ({overview?.friends.length ?? 0})</h3>
                <button className="more-btn" disabled={loading} onClick={() => void refresh(false)}>
                  {loading ? "Syncing..." : "Refresh"}
                </button>
              </div>
              {(overview?.friends.length ?? 0) === 0 ? (
                <p className="hint">No friends yet. Search a friend&apos;s @username above!</p>
              ) : (
                overview!.friends.map((f) => {
                  const recent = f.updatedAt > 0 && Date.now() / 1000 - f.updatedAt < 600;
                  const status = f.nowPlaying
                    ? `Playing ${f.nowPlaying}`
                    : recent
                    ? "Online"
                    : `@${f.username}`;
                  return (
                    <div className="fr-row clickable" key={f.uid} onClick={() => { onClose(); onOpenFriend(f.uid); }}>
                      <MiniAvatar name={f.displayName} avatar={f.avatar} color={f.accentColor} />
                      <div className="fr-meta">
                        <strong>{f.displayName}</strong>
                        <span className={f.nowPlaying ? "playing" : recent ? "online" : ""}>{status}</span>
                      </div>
                      <button
                        className="upd-toast-close"
                        aria-label={`Remove ${f.displayName}`}
                        title="Remove friend"
                        onClick={(e) => {
                          e.stopPropagation();
                          void remove(f.uid);
                        }}
                      >
                        &times;
                      </button>
                    </div>
                  );
                })
              )}
            </section>

            {(overview?.outgoing.length ?? 0) > 0 && (
              <section className="fr-sec">
                <h3>Sent ({overview!.outgoing.length})</h3>
                {overview!.outgoing.map((u) => (
                  <div className="fr-row" key={u.uid}>
                    <MiniAvatar name={u.displayName} avatar={u.avatar} color={u.accentColor} />
                    <div className="fr-meta">
                      <strong>{u.displayName}</strong>
                      <span>@{u.username}</span>
                    </div>
                    <span className="fr-chip">Pending</span>
                  </div>
                ))}
              </section>
            )}
          </div>
        )}
      </aside>
    </>
  );
}
