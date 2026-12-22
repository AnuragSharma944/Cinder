import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";

// Move and zoom a picture under a fixed frame, then save exactly what is inside the frame.
export default function ImageCropper({
  src,
  title,
  aspect, // frame width / height: 1 = square (avatar), 4 = wide (banner)
  outWidth, // size of the saved picture in pixels
  round,
  onCancel,
  onDone,
}: {
  src: string;
  title: string;
  aspect: number;
  outWidth: number;
  round?: boolean;
  onCancel: () => void;
  onDone: (png: string) => void;
}) {
  const FW = aspect >= 2 ? 480 : 320;
  const FH = Math.round(FW / aspect);
  const imgRef = useRef<HTMLImageElement>(null);
  const drag = useRef<{ px: number; py: number; ox: number; oy: number } | null>(null);
  const [nat, setNat] = useState<{ w: number; h: number } | null>(null);
  const [zoom, setZoom] = useState(1);
  const [off, setOff] = useState({ x: 0, y: 0 });

  useEffect(() => {
    const onKey = (e: globalThis.KeyboardEvent) => e.key === "Escape" && onCancel();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onCancel]);

  const base = nat ? Math.max(FW / nat.w, FH / nat.h) : 1; // scale at which the picture just covers the frame
  const scale = base * zoom;

  // The picture must always cover the frame.
  const clamp = (o: { x: number; y: number }, s: number) =>
    nat
      ? {
          x: Math.min(0, Math.max(FW - nat.w * s, o.x)),
          y: Math.min(0, Math.max(FH - nat.h * s, o.y)),
        }
      : o;

  const zoomTo = (z: number) => {
    if (!nat) return;
    const nz = Math.min(4, Math.max(1, z));
    const ns = base * nz;
    // keep whatever is in the middle of the frame in the middle
    const cx = (FW / 2 - off.x) / scale;
    const cy = (FH / 2 - off.y) / scale;
    setZoom(nz);
    setOff(clamp({ x: FW / 2 - cx * ns, y: FH / 2 - cy * ns }, ns));
  };

  const onDown = (e: PointerEvent<HTMLDivElement>) => {
    drag.current = { px: e.clientX, py: e.clientY, ox: off.x, oy: off.y };
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const onMove = (e: PointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d) return;
    setOff(clamp({ x: d.ox + (e.clientX - d.px), y: d.oy + (e.clientY - d.py) }, scale));
  };
  const onUp = () => {
    drag.current = null;
  };
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const step = 12;
    const move = (dx: number, dy: number) => {
      e.preventDefault();
      setOff((o) => clamp({ x: o.x + dx, y: o.y + dy }, scale));
    };
    if (e.key === "ArrowLeft") move(step, 0);
    else if (e.key === "ArrowRight") move(-step, 0);
    else if (e.key === "ArrowUp") move(0, step);
    else if (e.key === "ArrowDown") move(0, -step);
    else if (e.key === "+" || e.key === "=") zoomTo(zoom + 0.15);
    else if (e.key === "-") zoomTo(zoom - 0.15);
  };

  const finish = () => {
    const img = imgRef.current;
    if (!img || !nat) return;
    const canvas = document.createElement("canvas");
    canvas.width = outWidth;
    canvas.height = Math.round(outWidth / aspect);
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(img, -off.x / scale, -off.y / scale, FW / scale, FH / scale, 0, 0, canvas.width, canvas.height);
    onDone(canvas.toDataURL("image/png"));
  };

  return (
    <div className="dialog-backdrop top" onClick={onCancel}>
      <div
        className="glass dialog crop-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="crop-title"
        onClick={(e) => e.stopPropagation()}
      >
        <h2 id="crop-title">{title}</h2>
        <p className="hint">Drag to move the picture. Use the slider to zoom.</p>

        <div
          className="crop-frame"
          style={{ width: FW, height: FH }}
          tabIndex={0}
          role="application"
          aria-label="Crop area. Arrow keys move the picture, plus and minus zoom."
          onPointerDown={onDown}
          onPointerMove={onMove}
          onPointerUp={onUp}
          onPointerCancel={onUp}
          onKeyDown={onKeyDown}
        >
          <img
            ref={imgRef}
            src={src}
            alt=""
            draggable={false}
            className="crop-img"
            style={
              nat
                ? { width: nat.w * scale, height: nat.h * scale, transform: `translate(${off.x}px, ${off.y}px)` }
                : { visibility: "hidden" }
            }
            onLoad={(e) => {
              const w = e.currentTarget.naturalWidth;
              const h = e.currentTarget.naturalHeight;
              const b = Math.max(FW / w, FH / h);
              setNat({ w, h });
              setOff({ x: (FW - w * b) / 2, y: (FH - h * b) / 2 });
            }}
          />
          {round && <div className="crop-circle" aria-hidden="true" />}
        </div>

        <label className="crop-zoom">
          <span className="label">Zoom</span>
          <input
            type="range"
            min={1}
            max={4}
            step={0.01}
            value={zoom}
            onChange={(e) => zoomTo(Number(e.target.value))}
          />
        </label>

        <div className="dialog-actions">
          <button className="glass pill" onClick={onCancel}>Cancel</button>
          <button className="glass pill primary" onClick={finish} disabled={!nat}>
            Use this picture
          </button>
        </div>
      </div>
    </div>
  );
}
