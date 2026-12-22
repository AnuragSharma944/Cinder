import { useEffect, useRef, useState, type CSSProperties } from "react";
import { FEATURED } from "../data/sample";
import { useLibrary } from "../library";
import { useSettings } from "../settings";
import { colorsFor, heroUrls, logoUrls } from "../lib/art";
import { tidy } from "../lib/format";
import { bestHero } from "../lib/hero";
import { sgdbAssets, type SgdbAssets } from "../lib/sgdb";
import { steamDetails, steamFeatured, type Capsule } from "../lib/steam";
import { useSteamAssets } from "../lib/steamAssets";
import ArtImg from "../components/ArtImg";
import ArtBox from "../components/ArtBox";
import LogoImg from "../components/LogoImg";
import Rail from "../components/Rail";
import { ChevronLeft, ChevronRight } from "../components/Icons";
import type { Route } from "../types";

interface Slide {
  key: string;
  title: string;
  blurb: string;
  colors: [string, string];
  hero: string[];
  logo: string[];
  open: () => void;
}

const one = (u?: string | null): string[] => (u ? [u] : []);

function HeroCarousel({ slides }: { slides: Slide[] }) {
  const { settings } = useSettings();
  const [i, setI] = useState(0);
  const [paused, setPaused] = useState(false);
  const n = slides.length;

  useEffect(() => {
    if (paused || settings.reduceMotion || n < 2) return;
    const t = window.setInterval(() => setI((x) => (x + 1) % n), 7000);
    return () => window.clearInterval(t);
  }, [paused, settings.reduceMotion, n]);

  return (
    <section
      className="hero"
      aria-roledescription="carousel"
      aria-label="Featured Games"
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      onFocus={() => setPaused(true)}
      onBlur={() => setPaused(false)}
    >
      {slides.map((s, k) => (
        <article
          key={s.key}
          className={"slide" + (k === i ? " on" : "")}
          aria-hidden={k !== i}
          style={{
            background: `radial-gradient(70% 90% at 62% 30%, ${s.colors[0]}, transparent), linear-gradient(135deg, ${s.colors[0]}, ${s.colors[1]})`,
          }}
        >
          {s.hero.length > 0 && <ArtImg urls={s.hero} className="slide-img" />}
          <div className="slide-copy">
            <p className="eyebrow">Featured Games</p>
            <h1 className="sr">{s.title}</h1>
            {s.logo.length > 0 ? (
              <LogoImg
                urls={s.logo}
                className="slide-logo"
                fallback={<div className="slide-title" aria-hidden="true">{s.title}</div>}
              />
            ) : (
              <div className="slide-title" aria-hidden="true">{s.title}</div>
            )}
            {s.blurb && <p className="blurb">{s.blurb}</p>}
            <button
              className="glass pill cta"
              tabIndex={k === i ? 0 : -1}
              onClick={s.open}
            >
              View Game
            </button>
          </div>
        </article>
      ))}

      <button className="glass round arrow prev" aria-label="Previous game" onClick={() => setI((i + n - 1) % n)}>
        <ChevronLeft />
      </button>
      <button className="glass round arrow next" aria-label="Next game" onClick={() => setI((i + 1) % n)}>
        <ChevronRight />
      </button>

      <div className="dots">
        {slides.map((s, k) => (
          <button
            key={s.key}
            className={"dot-btn" + (k === i ? " on" : "")}
            aria-label={`Show ${s.title}`}
            aria-current={k === i}
            onClick={() => setI(k)}
          />
        ))}
      </div>
    </section>
  );
}

export default function Home({
  openGame,
  openApp,
  go,
}: {
  openGame: (id: string) => void;
  openApp: (id: number) => void;
  go: (r: Route) => void;
}) {
  const { settings } = useSettings();
  const { games, loading, artFor } = useLibrary();
  const [live, setLive] = useState<Capsule[]>([]);
  const [blurbs, setBlurbs] = useState<Record<number, string>>({});
  const [art, setArt] = useState<Record<number, SgdbAssets | null>>({});
  const [shots, setShots] = useState<Record<number, string[]>>({});
  const [picked, setPicked] = useState<Record<number, string>>({});
  const judged = useRef<Set<number>>(new Set());
  const key = settings.sgdbKey.trim();
  const sassets = useSteamAssets(live.map((c) => c.id));

  // The hero mixes what is selling best and what is new and popular on Steam.
  useEffect(() => {
    let off = false;
    steamFeatured()
      .then((f) => {
        if (off) return;
        const seen = new Set<number>();
        const picks = [...f.topSellers.slice(0, 3), ...f.newPopular.slice(0, 3), ...f.topSellers.slice(3, 6)]
          .filter((c) => !seen.has(c.id) && seen.add(c.id));
        setLive(picks.slice(0, 5));
      })
      .catch(() => {});
    return () => {
      off = true;
    };
  }, []);

  useEffect(() => {
    live.forEach((c) => {
      steamDetails(c.id)
        .then((d) => {
          setBlurbs((b) => ({ ...b, [c.id]: d.shortDescription }));
          setShots((m) => ({ ...m, [c.id]: d.screenshots.map((x) => x.full) }));
        })
        .catch(() => {});
    });
  }, [live]);

  // Fetch hero art and clean logos from SteamGridDB (personal key or built-in proxy).
  useEffect(() => {
    if (live.length === 0) return;
    let off = false;
    (async () => {
      for (const c of live) {
        if (off) return;
        try {
          const a = await sgdbAssets(key, `app:${c.id}`, c.name, c.id);
          if (!off) setArt((m) => ({ ...m, [c.id]: a }));
        } catch {
          if (!off) setArt((m) => ({ ...m, [c.id]: null }));
        }
      }
    })();
    return () => {
      off = true;
    };
  }, [live, key]);

  // Pick the fullest-looking hero for each slide. The first store screenshot is
  // skipped on purpose: it is often a sale banner or has UI icons on it.
  useEffect(() => {
    live.forEach((c) => {
      const list = shots[c.id];
      if (!list || judged.current.has(c.id)) return;
      if (art[c.id] === undefined) return; // wait for SteamGridDB
      judged.current.add(c.id);
      const candidates = [
        ...one(art[c.id]?.hero),
        ...one(sassets[c.id]?.hero),
        ...list.slice(1, 5),
        ...heroUrls(c.id),
      ];
      if (candidates.length < 2) return;
      bestHero(candidates)
        .then((u) => u && setPicked((m) => ({ ...m, [c.id]: u })))
        .catch(() => {});
    });
  }, [live, shots, art, key]);

  const slides: Slide[] =
    live.length > 0
      ? live.map((c) => ({
          key: `app-${c.id}`,
          title: tidy(c.name),
          blurb: blurbs[c.id] ?? "",
          colors: colorsFor(c.name),
          // The judged pick first; then clean banners and later screenshots as backups.
          // The first screenshot is last resort only.
          hero: [
            ...one(picked[c.id]),
            ...one(art[c.id]?.hero),
            ...one(sassets[c.id]?.hero),
            ...(shots[c.id] ?? []).slice(1, 4),
            ...heroUrls(c.id),
            ...(shots[c.id] ?? []).slice(0, 1),
            c.header,
          ],
          logo: [...one(sassets[c.id]?.logo), ...logoUrls(c.id), ...one(art[c.id]?.logo)],
          open: () => openApp(c.id),
        }))
      : FEATURED.map((g) => ({
          key: g.id,
          title: g.title,
          blurb: g.blurb,
          colors: g.colors,
          hero: [],
          logo: [],
          open: () => openGame(g.id),
        }));

  // Show all installed library games in Continue Playing (most recently played first).
  const installed = games.filter((g) => g.installed);
  const continuing = installed.length > 0 ? installed : games;
  const recent = [...games].sort((a, b) => b.addedAt - a.addedAt).slice(0, 10);

  return (
    <div className="home">
      <HeroCarousel slides={slides} />

      {games.length === 0 ? (
        <div className="glass empty home-empty">
          <h2>{loading ? "Looking for your games..." : "Your library is empty"}</h2>
          <p>Cinder finds games installed through Steam, Epic Games, and GOG, or you can add one yourself.</p>
          {!loading && (
            <button className="glass pill" onClick={() => go({ page: "library" })}>
              Open Library
            </button>
          )}
        </div>
      ) : (
        <>
          <Rail title="Continue Playing" className="icons">
            {continuing.map((g, idx) => {
              const clamped = Math.min(idx, 7);
              const dist = clamped - 3.5;
              const style = {
                "--ux": `${Math.round(dist * 34)}px`,
                "--uy": `${Math.round(48 + Math.abs(dist) * 16)}px`,
                "--ud": `${Math.round(120 + (3.5 - Math.abs(dist)) * 26 + (idx > 7 ? (idx - 7) * 28 : 0))}ms`,
              } as CSSProperties;
              return (
                <button
                  key={g.id}
                  className="squircle"
                  style={style}
                  aria-label={`Open ${tidy(g.title)}`}
                  title={tidy(g.title)}
                  onClick={() => openGame(g.id)}
                >
                  <ArtBox urls={artFor(g).icon} seed={g.title} aspect={1} plainBg />
                </button>
              );
            })}
          </Rail>

          <Rail title="Recently Added" className="shelf">
            {recent.map((g, idx) => {
              const clamped = Math.min(idx, 4);
              const dist = clamped - 1.5;
              const style = {
                "--ux": `${Math.round(dist * 46)}px`,
                "--uy": `${Math.round(86 + Math.abs(dist) * 18)}px`,
                "--ud": `${Math.round(180 + Math.abs(dist) * 42 + (idx > 4 ? (idx - 4) * 32 : 0))}ms`,
              } as CSSProperties;
              return (
                <button key={g.id} className="shelf-card" style={style} onClick={() => openGame(g.id)}>
                  <ArtBox urls={artFor(g).wide} seed={g.title} aspect={300 / 170} />
                  <span className="glass pill tag">{tidy(g.title)}</span>
                </button>
              );
            })}
          </Rail>
        </>
      )}
    </div>
  );
}
