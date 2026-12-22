import { useEffect, useState, type ReactNode } from "react";

export interface LoadInfo {
  w: number;
  h: number;
  url: string;
}

// Tries each address in order. If none loads, shows `fallback` (or nothing,
// which lets the background behind it show through).
export default function ArtImg({
  urls,
  alt = "",
  className,
  fallback,
  onLoad,
}: {
  urls: string[];
  alt?: string;
  className?: string;
  fallback?: ReactNode;
  onLoad?: (info: LoadInfo) => void;
}) {
  const [i, setI] = useState(0);
  const key = urls.join("|");
  useEffect(() => setI(0), [key]);
  if (i >= urls.length) return <>{fallback ?? null}</>;
  return (
    <img
      className={className}
      src={urls[i]}
      alt={alt}
      loading="lazy"
      draggable={false}
      onError={() => setI(i + 1)}
      onLoad={(e) =>
        onLoad?.({
          w: e.currentTarget.naturalWidth,
          h: e.currentTarget.naturalHeight,
          url: urls[i],
        })
      }
    />
  );
}
