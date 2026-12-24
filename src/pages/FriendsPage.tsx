import { useEffect, useState } from "react";
import { formatPlaytime } from "../lib/format";
import {
  socialRemoveFriend,
  socialRespondRequest,
  socialSearchUser,
  socialSendRequest,
  type SocialUser,
} from "../lib/social";
import { useSocial } from "../social";

function PageAvatar({
  name,
  avatar,
  color,
  size = 48,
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

export default function FriendsPage({
  onOpenFriend,
  onGoAccount,
}: {
  onOpenFriend: (uid: string) => void;
  onGoAccount: () => void;
}) {
  const { signedIn, overview, loading, error, refresh, setUsernameModalOpen } = useSocial();
  const [query, setQuery] = useState("");
  const [found, setFound] = useState<SocialUser | null>(null);
  const [searched, setSearched] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);

  useEffect(() => {
    if (signedIn) void refresh(false);
  }, [signedIn, refresh]);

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

  return (
    <div className="page-pad friends-page">
      <div className="lib-head">
        <div>
          <h1>Friends</h1>
          <p className="hint">
            {signedIn
              ? `${overview?.friends.length ?? 0} friends · private playtime & showcase`
              : "Connect your Google account to add friends and share your profile"}
          </p>
        </div>
        {signedIn && (
          <div className="fr-page-tools">
            <input
              className="glass field wide"
              placeholder="Search friend by @username"
              aria-label="Search friend username"
              spellCheck={false}
              autoComplete="off"
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setSearched(false);
              }}
              onKeyDown={(e) => e.key === "Enter" && void search()}
            />
            <button className="glass pill primary" disabled={busy === "search"} onClick={() => void search()}>
              {busy === "search" ? "Searching..." : "Find"}
            </button>
            <button className="glass pill" disabled={loading} onClick={() => void refresh(false)}>
              {loading ? "Syncing..." : "Refresh"}
            </button>
          </div>
        )}
      </div>

      {!signedIn ? (
        <div className="glass empty" style={{ marginLeft: 0 }}>
          <h2>Sign in to use Friends</h2>
          <p>
            Claim a unique <code>@username</code>, add friends, and showcase your favorite games,
            playtime, banner, and live status.
          </p>
          <button className="glass pill primary" onClick={onGoAccount}>
            Go to Account
          </button>
        </div>
      ) : (
        <div className="fr-page-body">
          {me && (
            <div className="glass fr-me-card">
              <PageAvatar name={me.displayName} avatar={me.avatar} color={me.accentColor} size={56} />
              <div className="fr-me-meta">
                <strong>{me.displayName}</strong>
                <span>@{me.username}</span>
              </div>
              {!me.usernameLocked ? (
                <button className="glass pill primary" onClick={() => setUsernameModalOpen(true)}>
                  Set your @username (1×)
                </button>
              ) : (
                <span className="fr-lock">Username locked</span>
              )}
            </div>
          )}

          {msg && <p className="hint">{msg}</p>}
          {error && <p className="error">{error}</p>}
          {searched && !found && <p className="hint">No user found with that username.</p>}

          {found && (
            <div className="glass fr-row found" style={{ maxWidth: 560 }}>
              <PageAvatar name={found.displayName} avatar={found.avatar} color={found.accentColor} size={46} />
              <div className="fr-meta">
                <strong>{found.displayName}</strong>
                <span>@{found.username}</span>
              </div>
              {found.relation === "self" ? (
                <span className="fr-chip">You</span>
              ) : found.relation === "friend" ? (
                <button className="glass pill fr-mini-btn" onClick={() => onOpenFriend(found.uid)}>
                  View profile
                </button>
              ) : found.relation === "outgoing" ? (
                <span className="fr-chip">Pending</span>
              ) : found.relation === "incoming" ? (
                <button className="glass pill primary fr-mini-btn" disabled={busy === found.uid} onClick={() => void respond(found.uid, true)}>
                  Accept
                </button>
              ) : (
                <button className="glass pill primary fr-mini-btn" disabled={busy === found.uid} onClick={() => void addFriend(found.uid)}>
                  Add Friend
                </button>
              )}
            </div>
          )}

          {(overview?.incoming.length ?? 0) > 0 && (
            <section className="fr-sec">
              <h2 className="rail-title">Friend Requests ({overview!.incoming.length})</h2>
              <div className="fr-grid">
                {overview!.incoming.map((u) => (
                  <div className="glass fr-card" key={u.uid}>
                    <PageAvatar name={u.displayName} avatar={u.avatar} color={u.accentColor} size={48} />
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
                        Decline
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </section>
          )}

          <section className="fr-sec">
            <h2 className="rail-title">Your Friends ({overview?.friends.length ?? 0})</h2>
            {(overview?.friends.length ?? 0) === 0 ? (
              <p className="hint">No friends yet. Search a friend&apos;s @username above to send a request!</p>
            ) : (
              <div className="fr-grid">
                {overview!.friends.map((f) => {
                  const recent = f.updatedAt > 0 && Date.now() / 1000 - f.updatedAt < 600;
                  const status = f.nowPlaying
                    ? `Playing ${f.nowPlaying}`
                    : recent
                    ? "Online"
                    : f.totalPlaytimeSecs > 0
                    ? `${formatPlaytime(f.totalPlaytimeSecs)} played`
                    : `@${f.username}`;
                  return (
                    <div className="glass fr-card clickable" key={f.uid} onClick={() => onOpenFriend(f.uid)}>
                      <PageAvatar name={f.displayName} avatar={f.avatar} color={f.accentColor} size={52} />
                      <div className="fr-meta">
                        <strong>{f.displayName}</strong>
                        <span className={f.nowPlaying ? "playing" : recent ? "online" : ""}>{status}</span>
                        <span style={{ fontSize: 11, opacity: 0.7 }}>@{f.username}</span>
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
                })}
              </div>
            )}
          </section>

          {(overview?.outgoing.length ?? 0) > 0 && (
            <section className="fr-sec">
              <h2 className="rail-title">Sent Requests ({overview!.outgoing.length})</h2>
              <div className="fr-grid">
                {overview!.outgoing.map((u) => (
                  <div className="glass fr-card" key={u.uid}>
                    <PageAvatar name={u.displayName} avatar={u.avatar} color={u.accentColor} size={46} />
                    <div className="fr-meta">
                      <strong>{u.displayName}</strong>
                      <span>@{u.username}</span>
                    </div>
                    <span className="fr-chip">Pending</span>
                  </div>
                ))}
              </div>
            </section>
          )}
        </div>
      )}
    </div>
  );
}
