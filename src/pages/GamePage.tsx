import { useEffect, useState } from "react";
import { useLibrary } from "../library";
import { useSettings } from "../settings";
import ArtImg from "../components/ArtImg";
import ConfirmDialog from "../components/ConfirmDialog";
import DownloadDialog from "../components/DownloadDialog";
import LogoImg from "../components/LogoImg";
import SavesCard from "../components/SavesCard";
import { gradientFor, heroUrls, logoUrls } from "../lib/art";
import { igdbGame, igdbKeys, type IgdbGame, type StoreLink } from "../lib/igdb";
import { steamDetails, type Details } from "../lib/steam";
import { useSteamAssets } from "../lib/steamAssets";
import {
  SOURCE_LABEL,
  formatLastPlayed,
  formatPlaytime,
  formatSize,
  tidy,
} from "../lib/format";

const one = (u?: string | null): string[] => (u ? [u] : []);

export default function GamePage({
  gameId,
  appId,
  igdbId: routeIgdbId,
  onBack,
  onOpenSettings,
}: {
  gameId?: string;
  appId?: number;
  igdbId?: number;
  onBack: () => void;
  onOpenSettings: () => void;
}) {
  const { settings } = useSettings();
  const keys = igdbKeys(settings);
  const { games, launch, toggleFavorite, removeGame, steamIdFor, igdbIdFor, artFor, error } = useLibrary();
  const game = gameId ? games.find((g) => g.id === gameId) : undefined;
  const igdbId = routeIgdbId ?? (game ? igdbIdFor(game) : undefined);

  const [igdb, setIgdb] = useState<IgdbGame | null>(null);
  const [details, setDetails] = useState<Details | null>(null);
  const [detailsError, setDetailsError] = useState<string | null>(null);
  const [shot, setShot] = useState<string | null>(null);
  const [downloading, setDownloading] = useState(false);
  const [removing, setRemoving] = useState(false);

  // IGDB details work for any store. If the game also has a Steam page, Steam adds reviews.
  const igdbSteam = igdb?.stores.find((s) => s.store === "steam" && s.appId)?.appId;
  const steamId = game ? steamIdFor(game) : appId ?? (igdbSteam ? Number(igdbSteam) : undefined);
  const art = game ? artFor(game) : null;
  const sassets = useSteamAssets(steamId ? [steamId] : []);
  const sa = steamId ? sassets[steamId] : undefined;

  useEffect(() => {
    setIgdb(null);
    if (!keys || !igdbId) return;
    let off = false;
    igdbGame(keys, igdbId)
      .then((g) => !off && setIgdb(g))
      .catch(() => {});
    return () => {
      off = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [igdbId, settings.igdbClientId, settings.igdbClientSecret]);

  useEffect(() => {
    setDetails(null);
    setDetailsError(null);
    if (!steamId) return;
    let off = false;
    steamDetails(steamId)
      .then((d) => !off && setDetails(d))
      .catch((e) => !off && setDetailsError(String(e instanceof Error ? e.message : e)));
    return () => {
      off = true;
    };
  }, [steamId]);

  useEffect(() => {
    if (!shot) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setShot(null);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [shot]);

  if (!game && !appId && !routeIgdbId) {
    return (
      <div className="page-pad stub">
        <h1>Game not found</h1>
        <p>This game is not in your library.</p>
      </div>
    );
  }

  const title = tidy(game?.title ?? igdb?.name ?? details?.name ?? "Game");
  const description = igdb?.summary || details?.shortDescription || "";
  const developers = igdb?.developers.length ? igdb.developers : details?.developers ?? [];
  const publishers = details?.publishers ?? [];
  const releaseDate = igdb?.releaseDate || details?.releaseDate || "";
  const genres = igdb?.genres.length ? igdb.genres : details?.genres ?? [];
  const shots = igdb?.screenshots.length ? igdb.screenshots : details?.screenshots ?? [];

  const heroList = [
    ...(art ? art.hero : [...one(sa?.hero), ...(steamId ? heroUrls(steamId) : [])]),
    ...one(igdb?.hero),
    ...(shots[0] ? [shots[0].full] : []),
    ...one(details?.headerImage),
  ];
  const logoList = art ? art.logo : [...one(sa?.logo), ...(steamId ? logoUrls(steamId) : [])];

  const reviews =
    details && details.reviewDesc && details.totalReviews > 0
      ? `${details.reviewDesc} (${details.totalReviews.toLocaleString()} reviews)`
      : igdb?.rating
      ? `IGDB rating ${igdb.rating}/100 (${igdb.ratingCount.toLocaleString()} ratings)`
      : null;

  // Stores that sell the game. Steam is added if we know its page but IGDB did not list it.
  const stores: StoreLink[] = [...(igdb?.stores ?? [])];
  if (steamId && !stores.some((s) => s.store === "steam")) {
    stores.unshift({
      store: "steam",
      url: `https://store.steampowered.com/app/${steamId}`,
      appId: String(steamId),
    });
  }

  const canRemove = !!game && (!game.installed || game.source === "local");
  const needsDownload = !game || !game.installed;

  return (
    <div className="gamepage">
      <div className="game-hero" style={{ background: gradientFor(title) }}>
        {heroList.length > 0 && <ArtImg urls={heroList} className="hero-img" />}
        <div className="game-hero-copy">
          <h1 className="sr">{title}</h1>
          {logoList.length > 0 ? (
            <LogoImg
              urls={logoList}
              className="game-logo"
              fallback={<div className="game-title" aria-hidden="true">{title}</div>}
            />
          ) : (
            <div className="game-title" aria-hidden="true">{title}</div>
          )}
        </div>
      </div>

      <div className="game-body">
        <div className="game-actions">
          {game?.installed && (
            <button className="glass pill play" onClick={() => launch(game.id)}>
              Play
            </button>
          )}
          {needsDownload && (
            <button className="glass pill play" onClick={() => setDownloading(true)}>
              Download
            </button>
          )}
          {game && (
            <button
              className="glass round"
              aria-label={game.favorite ? "Remove from favorites" : "Add to favorites"}
              aria-pressed={game.favorite}
              style={{ color: game.favorite ? "#ff6fae" : undefined }}
              onClick={() => toggleFavorite(game.id)}
            >
              &#9829;
            </button>
          )}
          {canRemove && (
            <button className="glass pill" onClick={() => setRemoving(true)}>
              Remove from library
            </button>
          )}
          {reviews && <span className="review">{reviews}</span>}
        </div>

        {error && <p className="error" role="alert">{error}</p>}
        {detailsError && !igdb && (
          <p className="hint">Store details are not available right now: {detailsError}</p>
        )}
        {!keys && game && !steamId && (
          <p className="hint">Connect IGDB in Settings to get descriptions and artwork for games from any store.</p>
        )}

        {description && <p className="about">{description}</p>}

        <dl className="facts">
          {game && (
            <>
              <div><dt>Store</dt><dd>{SOURCE_LABEL[game.source] ?? game.source}</dd></div>
              <div><dt>Size</dt><dd>{formatSize(game.sizeBytes)}</dd></div>
              <div><dt>Last played</dt><dd>{formatLastPlayed(game.lastPlayed)}</dd></div>
              <div><dt>Playtime</dt><dd>{formatPlaytime(game.playtimeSecs)}</dd></div>
            </>
          )}
          {developers.length > 0 && <div><dt>Developer</dt><dd>{developers.join(", ")}</dd></div>}
          {publishers.length > 0 && <div><dt>Publisher</dt><dd>{publishers.join(", ")}</dd></div>}
          {releaseDate && <div><dt>Release date</dt><dd>{releaseDate}</dd></div>}
          {genres.length > 0 && <div><dt>Genres</dt><dd>{genres.join(", ")}</dd></div>}
        </dl>

        {game && <SavesCard gameId={game.id} onSetup={onOpenSettings} />}

        {shots.length > 0 && (
          <>
            <h2 className="rail-title">Game Media</h2>
            <div className="shots">
              {shots.slice(0, 8).map((s) => (
                <button key={s.full} className="shot" aria-label="View screenshot" onClick={() => setShot(s.full)}>
                  <img src={s.thumb} alt="" loading="lazy" draggable={false} />
                </button>
              ))}
            </div>
          </>
        )}

        {igdb && <p className="hint credit">Game data from IGDB.com</p>}
      </div>

      {shot && (
        <div className="lightbox" role="dialog" aria-modal="true" aria-label="Screenshot" onClick={() => setShot(null)}>
          <img src={shot} alt="" />
        </div>
      )}

      {downloading && (
        <DownloadDialog title={title} stores={stores} onClose={() => setDownloading(false)} />
      )}

      {removing && game && (
        <ConfirmDialog
          title={`Remove ${title}?`}
          body={
            game.source === "local"
              ? "This removes it from Cinder's library. The game's files are not touched."
              : "This game is not installed. This only removes it from Cinder's library, and it comes back if you install it again and scan."
          }
          confirmLabel="Remove"
          danger
          onClose={() => setRemoving(false)}
          onConfirm={async () => {
            await removeGame(game.id);
            setRemoving(false);
            onBack();
          }}
        />
      )}
    </div>
  );
}
