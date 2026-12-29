import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { useLibrary } from "../library";
import { useSocial } from "../social";
import { useDownloads } from "../downloads";
import { useSettings } from "../settings";
import { pickPreferredUri, sourcesList, sourcesSearch, type SourceEntry } from "../lib/sources";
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
  onOpenSources,
  onOpenDownloads,
}: {
  gameId?: string;
  appId?: number;
  igdbId?: number;
  rawgId?: number;
  onBack: () => void;
  onOpenSettings: () => void;
  onOpenSources: () => void;
  onOpenDownloads: () => void;
}) {
  const { settings } = useSettings();
  const keys = igdbCreds(settings);
  const rKey = rawgCred(settings);
  const sgdbKey = settings.sgdbKey.trim();
  const { games, launch, toggleFavorite, removeGame, addToLibrary, steamIdFor, igdbIdFor, artFor, artTick, error } = useLibrary();
  const { syncNow } = useSocial();
  const { addUri } = useDownloads();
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
  const [hasSources, setHasSources] = useState(false);
  const [availMatches, setAvailMatches] = useState<SourceEntry[]>([]);
  const [checkingSources, setCheckingSources] = useState(false);
  const [dlOpen, setDlOpen] = useState(false);
  const [dlQuery, setDlQuery] = useState("");
  const [dlMatches, setDlMatches] = useState<SourceEntry[]>([]);
  const [dlSourceFilter, setDlSourceFilter] = useState<string>("all");
  const [dlLoading, setDlLoading] = useState(false);
  const [dlError, setDlError] = useState<string | null>(null);
  const [startingDl, setStartingDl] = useState(false);
  const rawgLookupTitle = game?.title ?? igdb?.name ?? details?.name ?? "";

  useEffect(() => {
    let off = false;
    sourcesList()
      .then((list) => {
        if (!off) setHasSources(list.some((s) => s.enabled));
      })
      .catch(() => {});
    return () => {
      off = true;
    };
  }, []);

  useEffect(() => {
    if (!dlOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setDlOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [dlOpen]);

  useEffect(() => {
    if (!dlOpen) return;
    let off = false;
    setDlLoading(true);
    setDlError(null);
    const t = window.setTimeout(() => {
      sourcesSearch(dlQuery)
        .then((rows) => !off && setDlMatches(rows))
        .catch((e) => !off && setDlError(String(e instanceof Error ? e.message : e)))
        .finally(() => !off && setDlLoading(false));
    }, 120);
    return () => {
      off = true;
      window.clearTimeout(t);
    };
  }, [dlOpen, dlQuery]);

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

  useEffect(() => {
    if (!game || game.installed || !hasSources || !title || title === "Game") {
      setAvailMatches([]);
      setCheckingSources(false);
      return;
    }
    let off = false;
    setCheckingSources(true);
    sourcesSearch(title)
      .then((rows) => {
        if (!off) setAvailMatches(rows);
      })
      .catch(() => {
        if (!off) setAvailMatches([]);
      })
      .finally(() => {
        if (!off) setCheckingSources(false);
      });
    return () => {
      off = true;
    };
  }, [game, hasSources, title]);

  const dlDisabled = !hasSources || checkingSources || availMatches.length === 0 || startingDl;
  const dlTooltip = !hasSources
    ? "No available download sources — add one in Settings → Sources"
    : checkingSources
    ? "Checking your sources…"
    : availMatches.length === 0
    ? "No available download sources"
    : availMatches.length === 1
    ? `Download from ${availMatches[0].sourceName}`
    : `${availMatches.length} download options available`;

  const handleDownloadClick = async () => {
    if (dlDisabled) return;
    if (availMatches.length === 1) {
      const uri = pickPreferredUri(availMatches[0].uris);
      if (!uri) return;
      setStartingDl(true);
      try {
        const ok = await addUri(uri);
        if (ok) onOpenDownloads();
      } finally {
        setStartingDl(false);
      }
      return;
    }
    setDlQuery(title);
    setDlSourceFilter("all");
    setDlOpen(true);
  };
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
          {game && !game.installed && (
            <span title={dlTooltip} style={{ display: "inline-flex" }}>
              <button
                className="glass pill play"
                disabled={dlDisabled}
                onClick={() => void handleDownloadClick()}
              >
                {startingDl ? "Starting..." : "Download"}
              </button>
            </span>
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
        {game && !game.installed && !checkingSources && (!hasSources || availMatches.length === 0) && (
          <p className="hint">
            No available download sources
            {!hasSources && (
              <>
                {" — "}
                <button type="button" className="more-btn" onClick={onOpenSources}>
                  Settings → Sources
                </button>
              </>
            )}
            .
          </p>
        )}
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

      {dlOpen &&
        createPortal(
          <div
            className="dialog-backdrop top"
            role="dialog"
            aria-modal="true"
            aria-label={`Download ${title}`}
            onClick={() => setDlOpen(false)}
          >
            <div className="glass dialog dl-picker-dialog" onClick={(e) => e.stopPropagation()} style={{ width: "min(560px, 92vw)" }}>
              <div className="dl-picker-head">
                <h2>{title}</h2>
                <p className="hint">Choose a download source</p>
              </div>
              {(() => {
                const counts = new Map<string, number>();
                for (const m of dlMatches) {
                  counts.set(m.sourceName, (counts.get(m.sourceName) ?? 0) + 1);
                }
                if (counts.size < 2) return null;
                return (
                  <div className="src-filter-row" role="tablist" aria-label="Filter by source">
                    <button
                      type="button"
                      role="tab"
                      aria-selected={dlSourceFilter === "all"}
                      className={"src-filter-pill" + (dlSourceFilter === "all" ? " on" : "")}
                      onClick={() => setDlSourceFilter("all")}
                    >
                      All ({dlMatches.length})
                    </button>
                    {[...counts.entries()].map(([name, count]) => (
                      <button
                        key={name}
                        type="button"
                        role="tab"
                        aria-selected={dlSourceFilter === name}
                        className={"src-filter-pill" + (dlSourceFilter === name ? " on" : "")}
                        onClick={() => setDlSourceFilter(name)}
                      >
                        {name} ({count})
                      </button>
                    ))}
                  </div>
                );
              })()}
              {dlError && <p className="error">{dlError}</p>}
              <div className="src-picker-list">
                {dlLoading ? (
                  <p className="hint">Searching your sources…</p>
                ) : dlMatches.length === 0 ? (
                  <p className="hint">
                    No matches found for &ldquo;{dlQuery}&rdquo; in your added sources. Try shortening the query or{" "}
                    <button
                      type="button"
                      className="more-btn"
                      onClick={() => {
                        setDlOpen(false);
                        onOpenSources();
                      }}
                    >
                      manage sources
                    </button>
                    .
                  </p>
                ) : (
                  dlMatches
                    .filter((m) => dlSourceFilter === "all" || m.sourceName === dlSourceFilter)
                    .map((m, i) => (
                      <div key={`${m.sourceId}-${m.title}-${i}`} className="src-picker-row">
                        <div className="src-picker-copy">
                          <strong title={m.title}>{m.title}</strong>
                          <span className="src-picker-meta">
                            <em className="src-picker-badge">{m.sourceName}</em>
                            {m.fileSize ? ` · ${m.fileSize}` : ""}
                            {m.uploadDate ? ` · ${m.uploadDate}` : ""}
                          </span>
                        </div>
                        <button
                          className="glass pill primary dl-btn"
                          onClick={async () => {
                            const uri = pickPreferredUri(m.uris);
                            if (!uri) return;
                            const ok = await addUri(uri);
                            if (ok) {
                              setDlOpen(false);
                              onOpenDownloads();
                            }
                          }}
                        >
                          Download
                        </button>
                      </div>
                    ))
                )}
              </div>
              <div className="dialog-actions">
                <button className="glass pill" onClick={() => setDlOpen(false)}>Close</button>
              </div>
            </div>
          </div>,
          document.body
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
