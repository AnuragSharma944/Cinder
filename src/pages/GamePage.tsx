import { useEffect, useState } from "react";
import { useLibrary } from "../library";
import { useSocial } from "../social";
import { useSettings } from "../settings";
import ArtImg from "../components/ArtImg";
import ConfirmDialog from "../components/ConfirmDialog";
import LogoImg from "../components/LogoImg";
import Rail from "../components/Rail";
import SavesCard from "../components/SavesCard";
import { ChevronLeft, ChevronRight } from "../components/Icons";
import { gradientFor, heroUrls, logoUrls } from "../lib/art";
import { igdbCreds, igdbGame, type IgdbGame, type IgdbShot } from "../lib/igdb";
import { rawgCred, rawgGame, rawgSearch } from "../lib/rawg";
import { sgdbAssets, type SgdbAssets } from "../lib/sgdb";
import { findSteamApp, steamDetails, type Details } from "../lib/steam";
import { useSteamAssets } from "../lib/steamAssets";
import {
  SOURCE_LABEL,
  formatLastPlayed,
  formatPlaytime,
  formatSize,
  tidy,
} from "../lib/format";

const one = (u?: string | null): string[] => (u ? [u] : []);
const normTitle = (s: string) =>
  tidy(s)
    .toLowerCase()
    .replace(/\b(enhanced|legacy|special|definitive|remastered|ultimate|deluxe|goty|game of the year|edition)\b/g, "")
    .replace(/[^a-z0-9]+/g, "");

export default function GamePage({
  gameId,
  appId,
  igdbId: routeIgdbId,
  rawgId: routeRawgId,
  onBack,
  onOpenSettings,
}: {
  gameId?: string;
  appId?: number;
  igdbId?: number;
  rawgId?: number;
  onBack: () => void;
  onOpenSettings: () => void;
}) {
  const { settings } = useSettings();
  const keys = igdbCreds(settings);
  const rKey = rawgCred(settings);
  const sgdbKey = settings.sgdbKey.trim();
  const { games, launch, toggleFavorite, removeGame, addToLibrary, steamIdFor, igdbIdFor, artFor, artTick, error } = useLibrary();
  const { syncNow } = useSocial();
  const routeKey = routeIgdbId
    ? `igdb:${routeIgdbId}`
    : routeRawgId
    ? `rawg:${routeRawgId}`
    : appId
    ? `steam:${appId}`
    : undefined;
  const game = gameId
    ? games.find((g) => g.id === gameId)
    : routeKey
    ? games.find((g) => g.id === routeKey)
    : undefined;
  const igdbId = routeIgdbId ?? (game ? igdbIdFor(game) : undefined);

  const [igdb, setIgdb] = useState<IgdbGame | null>(null);
  const [rawgShots, setRawgShots] = useState<IgdbShot[]>([]);
  const [dataSource, setDataSource] = useState<"igdb" | "rawg" | null>(null);
  const [fallbackSteamId, setFallbackSteamId] = useState<number | undefined>(undefined);
  const [storeSgdb, setStoreSgdb] = useState<SgdbAssets | null>(null);
  const [details, setDetails] = useState<Details | null>(null);
  const [detailsError, setDetailsError] = useState<string | null>(null);
  const [shot, setShot] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [aboutExpanded, setAboutExpanded] = useState(false);
  const rawgLookupTitle = game?.title ?? igdb?.name ?? details?.name ?? "";

  // Screenshots come from RAWG (personal key or built-in proxy); IGDB stays primary for all other data.
  useEffect(() => {
    setRawgShots([]);
    if ((routeRawgId && dataSource === "rawg") || !rawgLookupTitle) return;
    let off = false;
    (async () => {
      try {
        const hits = await rawgSearch(rKey, tidy(rawgLookupTitle));
        if (off || hits.length === 0) return;
        const target = normTitle(rawgLookupTitle);
        // Require an exact normalized title match so e.g. "GTA VI" never shows "GTA Vice City" shots.
        const best = hits.find((h) => normTitle(h.name) === target);
        if (!best) return;
        const rg = await rawgGame(rKey, best.id);
        if (!off && rg.screenshots.length > 0) {
          setRawgShots(rg.screenshots);
        }
      } catch {
        // Silently fall back to IGDB/Steam screenshots.
      }
    })();
    return () => {
      off = true;
    };
  }, [rKey, routeRawgId, dataSource, rawgLookupTitle, artTick]);

  // IGDB/RAWG details work for any store. If the game also has a Steam page (directly or via title lookup),
  // Steam adds its official transparent logo, hero banner, and reviews — no extra key needed.
  const igdbSteam = igdb?.stores.find((s) => s.store === "steam" && s.appId)?.appId;
  const directSteamId = game ? steamIdFor(game) : appId ?? (igdbSteam ? Number(igdbSteam) : undefined);
  const steamId = directSteamId ?? fallbackSteamId;

  useEffect(() => {
    setFallbackSteamId(undefined);
    if (directSteamId || !igdb?.name) return;
    let off = false;
    findSteamApp(igdb.name)
      .then((id) => !off && id && setFallbackSteamId(id))
      .catch(() => {});
    return () => {
      off = true;
    };
  }, [directSteamId, igdb?.name]);
  const art = game ? artFor(game) : null;
  const sassets = useSteamAssets(steamId ? [steamId] : []);
  const sa = steamId ? sassets[steamId] : undefined;

  useEffect(() => {
    setIgdb(null);
    setDataSource(null);
    let off = false;
    if (routeRawgId) {
      rawgGame(rKey, routeRawgId)
        .then((g) => {
          if (!off) {
            setIgdb(g);
            setDataSource("rawg");
          }
        })
        .catch(() => {});
    } else if (igdbId) {
      igdbGame(keys, igdbId)
        .then((g) => {
          if (!off) {
            setIgdb(g);
            setDataSource("igdb");
          }
        })
        .catch(() => {});
    }
    return () => {
      off = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [igdbId, routeRawgId, settings.igdbClientId, settings.igdbClientSecret, settings.rawgKey]);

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

  const shots =
    dataSource === "rawg" && igdb?.screenshots.length
      ? igdb.screenshots
      : rawgShots.length > 0
      ? rawgShots
      : igdb?.screenshots.length
      ? igdb.screenshots
      : details?.screenshots ?? [];
  const shotList = shots.slice(0, 8);
  const shotIndex = shot ? shotList.findIndex((s) => s.full === shot) : -1;

  useEffect(() => {
    if (!shot) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setShot(null);
      else if (e.key === "ArrowLeft" && shotIndex > 0) setShot(shotList[shotIndex - 1].full);
      else if (e.key === "ArrowRight" && shotIndex >= 0 && shotIndex < shotList.length - 1)
        setShot(shotList[shotIndex + 1].full);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [shot, shotIndex, shotList]);

  if (!game && !appId && !routeIgdbId && !routeRawgId) {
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

  // For store-only pages (RAWG / IGDB / Steam), fetch transparent logo & hero from SteamGridDB
  // so games without a Steam store page (e.g. Control Resonant) still get crisp logos.
  useEffect(() => {
    setStoreSgdb(null);
    if (game) return;
    const lookupTitle = igdb?.name ?? details?.name;
    if (!lookupTitle) return;
    const cacheId = routeRawgId
      ? `rawg:${routeRawgId}`
      : routeIgdbId
      ? `igdb:${routeIgdbId}`
      : steamId
      ? `steam:${steamId}`
      : null;
    if (!cacheId) return;
    let off = false;
    sgdbAssets(sgdbKey, cacheId, lookupTitle, steamId)
      .then((a) => !off && setStoreSgdb(a))
      .catch(() => {});
    return () => {
      off = true;
    };
  }, [game, sgdbKey, igdb?.name, details?.name, routeRawgId, routeIgdbId, steamId, artTick]);

  useEffect(() => {
    setAboutExpanded(false);
  }, [gameId, appId, routeIgdbId, routeRawgId]);

  const heroList = [
    ...(art
      ? art.hero
      : [...one(storeSgdb?.hero), ...one(sa?.hero), ...(steamId ? heroUrls(steamId) : [])]),
    ...one(igdb?.hero),
    ...(shots[0] ? [shots[0].full] : []),
    ...one(details?.headerImage),
  ];
  const logoList = art
    ? art.logo
    : [...one(storeSgdb?.logo), ...one(sa?.logo), ...(steamId ? logoUrls(steamId) : [])];
  const longAbout = description.length > 260;

  const reviews =
    details && details.reviewDesc && details.totalReviews > 0
      ? `${details.reviewDesc} (${details.totalReviews.toLocaleString()} reviews)`
      : igdb?.rating
      ? `${dataSource === "rawg" ? "RAWG rating" : "IGDB rating"} ${igdb.rating}/100 (${igdb.ratingCount.toLocaleString()} ratings)`
      : null;

  const canRemove = !!game && (!game.installed || game.source === "local");
  const canAdd = !game && !!(routeIgdbId || routeRawgId || appId);
  const handleAdd = async () => {
    if (adding) return;
    setAdding(true);
    try {
      if (routeIgdbId) await addToLibrary("igdb", String(routeIgdbId), title);
      else if (routeRawgId) await addToLibrary("rawg", String(routeRawgId), title);
      else if (appId) await addToLibrary("steam", String(appId), title);
    } finally {
      setAdding(false);
    }
  };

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
            <button
              className="glass pill play"
              onClick={() => {
                void launch(game.id);
                void syncNow(game.title);
              }}
            >
              Play
            </button>
          )}
          {canAdd && (
            <button className="glass pill play" disabled={adding} onClick={handleAdd}>
              {adding ? "Adding..." : "Add to Library"}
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
        {!keys && !rKey && game && !steamId && (
          <p className="hint">Connect RAWG or IGDB in Settings to get descriptions and artwork for games from any store.</p>
        )}

        {description && (
          <div className="about-wrap">
            <p className={"about" + (longAbout && !aboutExpanded ? " clamped" : "")}>{description}</p>
            {longAbout && (
              <button
                className="more-btn"
                aria-expanded={aboutExpanded}
                onClick={() => setAboutExpanded((v) => !v)}
              >
                {aboutExpanded ? "Show less" : "See more"}
              </button>
            )}
          </div>
        )}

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

        {game?.installed && <SavesCard gameId={game.id} onSetup={onOpenSettings} />}

        {shotList.length > 0 && (
          <Rail title="Game Media" className="shots" variant="page">
            {shotList.map((s) => (
              <button key={s.full} className="shot" aria-label="View screenshot" onClick={() => setShot(s.full)}>
                <img src={s.thumb} alt="" loading="lazy" draggable={false} />
              </button>
            ))}
          </Rail>
        )}

      </div>

      {shot && (
        <div className="lightbox" role="dialog" aria-modal="true" aria-label="Screenshot" onClick={() => setShot(null)}>
          {shotList.length > 1 && (
            <button
              className="glass round lb-arrow lb-prev"
              aria-label="Previous screenshot"
              disabled={shotIndex <= 0}
              onClick={(e) => {
                e.stopPropagation();
                if (shotIndex > 0) setShot(shotList[shotIndex - 1].full);
              }}
            >
              <ChevronLeft />
            </button>
          )}
          <img src={shot} alt="" onClick={(e) => e.stopPropagation()} />
          {shotList.length > 1 && (
            <button
              className="glass round lb-arrow lb-next"
              aria-label="Next screenshot"
              disabled={shotIndex < 0 || shotIndex >= shotList.length - 1}
              onClick={(e) => {
                e.stopPropagation();
                if (shotIndex >= 0 && shotIndex < shotList.length - 1) setShot(shotList[shotIndex + 1].full);
              }}
            >
              <ChevronRight />
            </button>
          )}
        </div>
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
