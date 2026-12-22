import { useEffect, useState } from "react";
import ArtImg from "./ArtImg";
import { gradientFor } from "../lib/art";
import { accentGradient, imageStats } from "../lib/imageStats";

// Fills its parent with a game's artwork.
// - The background is the game's own accent color (taken from the artwork).
// - If the picture's shape does not match the frame (a wide image in a tall frame,
//   say), the whole picture is shown uncropped and at full quality, on a soft blurred
//   copy of itself, instead of being stretched or cut.
export default function ArtBox({
  urls,
  seed,
  aspect,
  plainBg,
}: {
  urls: string[];
  seed: string; // used for the placeholder color until artwork loads
  aspect: number; // frame width / height
  plainBg?: boolean; // dark neutral backing for transparent game icons
}) {
  const [accent, setAccent] = useState<string | null>(null);
  const [mismatch, setMismatch] = useState(false);
  const [src, setSrc] = useState<string | null>(null);
  const key = urls.join("|");

  useEffect(() => {
    setAccent(null);
    setMismatch(false);
    setSrc(null);
  }, [key]);

  const bg = plainBg
    ? "linear-gradient(160deg, #1d2025, #101216)"
    : accent
    ? accentGradient(accent)
    : gradientFor(seed);

  return (
    <div className="artbox" style={{ background: bg }}>
      {mismatch && src && (
        <img className="art blur" src={src} alt="" aria-hidden="true" draggable={false} />
      )}
      <ArtImg
        urls={urls}
        className={"art" + (mismatch ? " contain" : "")}
        onLoad={({ w, h, url }) => {
          setSrc(url);
          const ratio = h > 0 ? w / h : 1;
          const sameShape = (ratio > 1.05 && aspect > 1.05) || (ratio < 0.95 && aspect < 0.95);
          setMismatch(h > 0 && !sameShape && Math.abs(Math.log(ratio / aspect)) > 0.3);
          if (!plainBg) imageStats(url).then((s) => s && setAccent(s.accent));
        }}
      />
    </div>
  );
}
