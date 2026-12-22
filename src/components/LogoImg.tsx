import { useState, type ReactNode } from "react";
import ArtImg from "./ArtImg";
import { imageStats } from "../lib/imageStats";

// A game's logo. Dark logos (like a navy title on an orange picture) are shown in
// white so they always stand out over artwork.
export default function LogoImg({
  urls,
  className,
  fallback,
}: {
  urls: string[];
  className: string;
  fallback: ReactNode;
}) {
  const [dark, setDark] = useState(false);
  return (
    <ArtImg
      urls={urls}
      className={className + (dark ? " invert" : "")}
      fallback={fallback}
      onLoad={({ url }) => {
        setDark(false);
        imageStats(url).then((s) => setDark(!!s && s.luminance < 0.32));
      }}
    />
  );
}
