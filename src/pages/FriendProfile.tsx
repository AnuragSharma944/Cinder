import { useEffect, useState } from "react";
import ArtBox from "../components/ArtBox";
import ConfirmDialog from "../components/ConfirmDialog";
import Poster from "../components/Poster";
import Rail from "../components/Rail";
import { formatPlaytime, tidy } from "../lib/format";
import {
  socialFriendProfile,
  socialRemoveFriend,
  type FriendProfileData,
} from "../lib/social";
import { useSocial } from "../social";

export default function FriendProfile({
  friendUid,
  onBack,
}: {
  friendUid: string;
  onBack: () => void;
}) {
  const { refresh } = useSocial();
  const [data, setData] = useState<FriendProfileData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [removing, setRemoving] = useState(false);

  useEffect(() => {
    setData(null);
    setError(null);
    let off = false;
    socialFriendProfile(friendUid)
      .then((d) => !off && setData(d))
      .catch((e) => !off && setError(String(e instanceof Error ? e.message : e)));
    return () => {
      off = true;
    };
  }, [friendUid]);

  if (error) {
    return (
      <div className="page-pad stub">
        <h1>Friend profile unavailable</h1>
        <p>{error}</p>
        <button className="glass pill" style={{ marginTop: 16 }} onClick={onBack}>
          Go back
        </button>
      </div>
    );
  }

  if (!data) {
    return (
      <div className="page-pad stub">
        <h1>Loading profile...</h1>
      </div>
    );
  }

  const maxSecs = data.topGames[0]?.playtimeSecs || 1;
  const stats: [string, string][] = [
    [String(data.gamesCount), "Games"],
    [`${Math.floor(data.totalPlaytimeSecs / 3600)} h`, "Played"],
    [String(data.favoritesCount), "Favorites"],
    [String(data.installedCount), "Installed"],
  ];

  const initial = (data.displayName.trim()[0] ?? "P").toUpperCase();

  return (
    <div className="profile">
      <div
        className="profile-banner"
        style={{ background: `linear-gradient(135deg, ${data.accentColor}, #0c0d10 80%)` }}
      >
        {data.banner && (
          <img className="art banner-img" src={data.banner} alt="" draggable={false} />
        )}
      </div>

      <div className="profile-sheet">
        <div className="profile-head">
          <span
            className="avatar avatar-xl"
            style={{ width: 112, height: 112, background: data.accentColor, fontSize: 44 }}
          >
            {data.avatar ? (
              <img className="avatar-img" src={data.avatar} alt="" referrerPolicy="no-referrer" />
            ) : (
              initial
            )}
          </span>
          <div className="profile-id">
            <h1>{data.displayName}</h1>
            <p className="hint">
              @{data.username}
              {data.bio ? ` · ${data.bio}` : ""}
            </p>
            {data.nowPlaying && (
              <span className="fr-now-pill">Playing {data.nowPlaying}</span>
            )}
          </div>
          <button className="glass pill" onClick={() => setRemoving(true)}>
            Remove friend
          </button>
        </div>

        <dl className="stats">
          {stats.map(([value, label]) => (
            <div key={label} className="glass stat">
              <dd>{value}</dd>
              <dt>{label}</dt>
            </div>
          ))}
        </dl>

        {data.favoriteGames.length > 0 && (
          <Rail title="Favorite Games" className="rail" variant="page">
            {data.favoriteGames.map((g, idx) => (
              <Poster
                key={`${g.title}-${idx}`}
                title={g.title}
                urls={g.cover ? [g.cover] : []}
                favorite
                onClick={() => {}}
              />
            ))}
          </Rail>
        )}

        <h2 className="rail-title">Most Played</h2>
        {data.topGames.length > 0 ? (
          <div className="mp-list">
            {data.topGames.map((g, idx) => (
              <div key={`${g.title}-${idx}`} className="mp-row">
                <span className="mp-icon">
                  <ArtBox urls={g.cover ? [g.cover] : []} seed={g.title} aspect={1} />
                </span>
                <span className="mp-main">
                  <span className="mp-title">{tidy(g.title)}</span>
                  <span className="mp-bar" aria-hidden="true">
                    <i
                      style={{
                        width: `${Math.max(6, (g.playtimeSecs / maxSecs) * 100)}%`,
                        background: data.accentColor,
                      }}
                    />
                  </span>
                </span>
                <span className="mp-time">{formatPlaytime(g.playtimeSecs)}</span>
              </div>
            ))}
          </div>
        ) : (
          <p className="hint">No playtime shared yet.</p>
        )}
      </div>

      {removing && (
        <ConfirmDialog
          title={`Remove ${data.displayName}?`}
          body={`You and @${data.username} will no longer be friends or see each other's full profile showcase.`}
          confirmLabel="Remove"
          danger
          onClose={() => setRemoving(false)}
          onConfirm={async () => {
            await socialRemoveFriend(data.uid);
            await refresh(false);
            setRemoving(false);
            onBack();
          }}
        />
      )}
    </div>
  );
}
