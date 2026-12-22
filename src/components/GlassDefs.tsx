import { useEffect } from "react";

// Smooth rounded-edge displacement map (neutral #808080 in the center, gentle
// inward/outward slope along the rim) so text stays crisp while curved glass
// edges refract background artwork like a convex meniscus.
const EDGE_MAP = encodeURIComponent(
  `<svg xmlns="http://www.w3.org/2000/svg" width="240" height="80" viewBox="0 0 240 80">
    <defs>
      <linearGradient id="rx" x1="0" y1="0" x2="1" y2="0">
        <stop offset="0%" stop-color="#ff0000"/>
        <stop offset="18%" stop-color="#800000"/>
        <stop offset="82%" stop-color="#800000"/>
        <stop offset="100%" stop-color="#000000"/>
      </linearGradient>
      <linearGradient id="gy" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stop-color="#00ff00"/>
        <stop offset="28%" stop-color="#008000"/>
        <stop offset="72%" stop-color="#008000"/>
        <stop offset="100%" stop-color="#000000"/>
      </linearGradient>
    </defs>
    <rect width="240" height="80" fill="#808080"/>
    <rect width="240" height="80" fill="url(#rx)" style="mix-blend-mode:screen" opacity="0.5"/>
    <rect width="240" height="80" fill="url(#gy)" style="mix-blend-mode:screen" opacity="0.5"/>
  </svg>`
);

/**
 * Provides Chromium/WebView2 SVG optical refraction filters and subtle
 * pointer-reactive specular coordinates (`--gx`, `--gy`) for `.glass` elements.
 */
export default function GlassDefs() {
  useEffect(() => {
    let raf = 0;
    let lastEl: HTMLElement | null = null;
    let lx = 0;
    let ly = 0;

    const flush = () => {
      raf = 0;
      if (!lastEl) return;
      const r = lastEl.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) return;
      const x = ((lx - r.left) / r.width) * 100;
      const y = ((ly - r.top) / r.height) * 100;
      lastEl.style.setProperty("--gx", `${x.toFixed(1)}%`);
      lastEl.style.setProperty("--gy", `${y.toFixed(1)}%`);
    };

    const onMove = (e: PointerEvent) => {
      const root = document.documentElement;
      if (root.dataset.glass !== "full" || root.dataset.motion === "reduced") return;
      const target = (e.target as HTMLElement | null)?.closest(".glass, .lens") as HTMLElement | null;
      if (!target) return;
      lastEl = target;
      lx = e.clientX;
      ly = e.clientY;
      if (!raf) raf = window.requestAnimationFrame(flush);
    };

    window.addEventListener("pointermove", onMove, { passive: true });
    return () => {
      window.removeEventListener("pointermove", onMove);
      if (raf) window.cancelAnimationFrame(raf);
    };
  }, []);

  return (
    <svg
      aria-hidden="true"
      focusable="false"
      width="0"
      height="0"
      style={{ position: "fixed", left: -9999, top: -9999, pointerEvents: "none" }}
    >
      <defs>
        {/* Soft curved-edge refraction for floating pills, nav capsule, toast */}
        <filter id="tahoe-glass" x="-10%" y="-10%" width="120%" height="120%" colorInterpolationFilters="sRGB">
          <feImage
            href={`data:image/svg+xml,${EDGE_MAP}`}
            x="0"
            y="0"
            width="100%"
            height="100%"
            preserveAspectRatio="none"
            result="map"
          />
          <feDisplacementMap
            in="SourceGraphic"
            in2="map"
            scale="16"
            xChannelSelector="R"
            yChannelSelector="G"
            result="displaced"
          />
          <feGaussianBlur in="displaced" stdDeviation="0.4" />
        </filter>

        {/* Stronger optical lensing for the clear-glass nav selector droplet */}
        <filter id="tahoe-lens" x="-15%" y="-15%" width="130%" height="130%" colorInterpolationFilters="sRGB">
          <feImage
            href={`data:image/svg+xml,${EDGE_MAP}`}
            x="0"
            y="0"
            width="100%"
            height="100%"
            preserveAspectRatio="none"
            result="map"
          />
          <feDisplacementMap
            in="SourceGraphic"
            in2="map"
            scale="24"
            xChannelSelector="R"
            yChannelSelector="G"
          />
        </filter>
      </defs>
    </svg>
  );
}
