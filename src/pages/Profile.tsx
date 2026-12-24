import { useState } from "react";
import { useLibrary } from "../library";
import { useProfile } from "../profile";
import { useSocial } from "../social";
import ArtBox from "../components/ArtBox";
import ArtImg from "../components/ArtImg";
import Avatar from "../components/Avatar";
import EditProfileDialog from "../components/EditProfileDialog";
import Poster from "../components/Poster";
import Rail from "../components/Rail";
import { formatPlaytime, tidy } from "../lib/format";

export default function Profile({ openGame }: { openGame: (id: string) => void }) {
  const { profile, avatarUrl, bannerUrl } = useProfile();
  const { overview, setUsernameModalOpen } = useSocial();
  const { games, artFor } = useLibrary();
  const [editing, setEditing] = useState(false);

  const totalSecs = games.reduce((sum, g) => sum + g.playtimeSecs, 0);
  const mostPlayed = [...games]
    .filter((g) => g.playtimeSecs > 0)
    .sort((a, b) => b.playtimeSecs - a.playtimeSecs)
    .slice(0, 5);
  const favorites = games.filter((g) => g.favorite);
  const installed = games.filter((g) => g.installed).length;
  const maxSecs = mostPlayed[0]?.playtimeSecs ?? 1;

  // The banner shows art from the game you play most (or a favorite).
  const topGame = mostPlayed[0] ?? favorites[0] ?? games[0];
  const banner = topGame ? artFor(topGame).hero : [];
  const color = profile.accentColor;
  const ownBanner = profile.useAvatarAsBanner ? avatarUrl : bannerUrl;

  const stats: [string, string][] = [
    [String(games.length), "Games"],
    [`${Math.floor(totalSecs / 3600)} h`, "Played"],
    [String(favorites.length), "Favorites"],
    [String(installed), "Installed"],
  ];

  return (
    <div className="profile">
      <div
        className="profile-banner"
        style={{ background: `linear-gradient(135deg, ${color}, #0c0d10 80%)` }}
      >
        {ownBanner ? (
          <img className="art banner-img" src={ownBanner} alt="" draggable={false} />
        ) : (
          banner.length > 0 && <ArtImg urls={banner} className="art banner-img" />
        )}
      </div>

      <div className="profile-sheet">
        <div className="profile-head">
          <Avatar size={112} className="avatar-xl" />
          <div className="profile-id">
            <h1>{profile.displayName}</h1>
            <p className="hint">
              {overview?.me.username ? `@${overview.me.username} · ` : ""}
              {profile.bio || "No status yet"}
            </p>
            {overview?.me && !overview.me.usernameLocked && (
              <button
                className="more-btn"
                onClick={() => setUsernameModalOpen(true)}
              >
                Set your unique @username (1×)
              </button>
            )}
          </div>
          <button className="glass pill" onClick={() => setEditing(true)}>
            Edit profile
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

        {favorites.length > 0 ? (
          <Rail title="Favorite Games" className="rail" variant="page">
            {favorites.map((g) => (
              <Poster
                key={g.id}
                title={g.title}
                urls={artFor(g).cover}
                favorite
                onClick={() => openGame(g.id)}
              />
            ))}
          </Rail>
        ) : (
          <>
            <h2 className="rail-title">Favorite Games</h2>
            <p className="hint">Tap the heart on a game's page to add it here.</p>
          </>
        )}

        <h2 className="rail-title">Most Played</h2>
        {mostPlayed.length > 0 ? (
          <div className="mp-list">
            {mostPlayed.map((g) => (
              <button key={g.id} className="mp-row" onClick={() => openGame(g.id)}>
                <span className="mp-icon">
                  <ArtBox urls={artFor(g).icon} seed={g.title} aspect={1} />
                </span>
                <span className="mp-main">
                  <span className="mp-title">{tidy(g.title)}</span>
                  <span className="mp-bar" aria-hidden="true">
                    <i style={{ width: `${Math.max(6, (g.playtimeSecs / maxSecs) * 100)}%`, background: color }} />
                  </span>
                </span>
                <span className="mp-time">{formatPlaytime(g.playtimeSecs)}</span>
              </button>
            ))}
          </div>
        ) : (
          <p className="hint">Play time shows up here after you launch games from Cinder.</p>
        )}
      </div>

      {editing && <EditProfileDialog onClose={() => setEditing(false)} />}
    </div>
  );
}
