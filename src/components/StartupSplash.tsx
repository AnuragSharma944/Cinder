import { useEffect, useRef, useState } from "react";
import { useLibrary } from "../library";
import { useSettings } from "../settings";

const WORD = "Cinder";
const LETTERS = Array.from(WORD);
const MIN_SHOW_MS = 1850;
const MAX_WAIT_MS = 2800;
const EXIT_MS = 1250;

export default function StartupSplash() {
  const { loading } = useLibrary();
  const { settings } = useSettings();
  const [minDone, setMinDone] = useState(false);
  const [timedOut, setTimedOut] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const [gone, setGone] = useState(false);
  const startedRef = useRef(false);

  // Stage home elements behind the splash once on initial app launch.
  useEffect(() => {
    if (startedRef.current || gone) return;
    const root = document.documentElement;
    if (!settings.reduceMotion) {
      root.dataset.unlock = "locked";
    }
    return () => {
      if (!startedRef.current && root.dataset.unlock === "locked") {
        delete root.dataset.unlock;
      }
    };
  }, [settings.reduceMotion, gone]);

  useEffect(() => {
    const minMs = settings.reduceMotion ? 450 : MIN_SHOW_MS;
    const tMin = window.setTimeout(() => setMinDone(true), minMs);
    const tMax = window.setTimeout(() => setTimedOut(true), MAX_WAIT_MS);
    return () => {
      window.clearTimeout(tMin);
      window.clearTimeout(tMax);
    };
  }, [settings.reduceMotion]);

  const ready = (minDone && !loading) || timedOut;

  // Important: keep `leaving` out of deps so setLeaving(true) does not cancel tExit
  // and leave `data-unlock="unlocking"` stuck on <html> (which replayed the wave on Home clicks).
  useEffect(() => {
    if (!ready || startedRef.current) return;
    startedRef.current = true;
    setLeaving(true);
    const root = document.documentElement;
    if (!settings.reduceMotion) {
      root.dataset.unlock = "unlocking";
    }
    const tExit = window.setTimeout(() => {
      delete root.dataset.unlock;
      setGone(true);
    }, settings.reduceMotion ? 220 : EXIT_MS);
    return () => {
      window.clearTimeout(tExit);
      delete root.dataset.unlock;
    };
  }, [ready, settings.reduceMotion]);

  if (gone) return null;

  return (
    <div
      className={"splash" + (leaving ? " leaving" : "")}
      role="status"
      aria-live="polite"
      aria-label="Cinder"
    >
      <div className="splash-ambient" aria-hidden="true" />
      <h1 className="splash-ramp" aria-hidden="true">
        {LETTERS.map((ch, idx) => (
          <span className="splash-mask" key={idx}>
            <span
              className="splash-char"
              style={{ animationDelay: `${idx * 65 + idx * idx * 14}ms` }}
            >
              {ch}
            </span>
          </span>
        ))}
      </h1>
    </div>
  );
}
