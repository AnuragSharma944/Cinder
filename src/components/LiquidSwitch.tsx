import { useRef, useState, type CSSProperties } from "react";

const MAX_X = 20;

interface Props {
  checked: boolean;
  onChange: () => void;
  ariaLabel?: string;
  ariaLabelledBy?: string;
  className?: string;
}

/**
 * Interactive Liquid Glass capsule toggle.
 * - Zero animation on initial mount or tab/section switch.
 * - Supports quick click, press-and-hold crystal glass lens, and pointer drag
 *   with live track color cross-fade.
 */
export default function LiquidSwitch({
  checked,
  onChange,
  ariaLabel,
  ariaLabelledBy,
  className,
}: Props) {
  const [pressed, setPressed] = useState(false);
  const [dragX, setDragX] = useState<number | null>(null);
  const [anim, setAnim] = useState<"on" | "off" | null>(null);
  const startRef = useRef<{ x: number; base: number; moved: boolean } | null>(null);
  const suppressClickRef = useRef(false);

  const playToggleAnim = (next: boolean) => {
    if (anim === null) {
      setAnim(next ? "on" : "off");
    } else {
      setAnim(null);
      // Frame reset guarantees restart if user rapidly double-clicks.
      window.requestAnimationFrame(() => {
        setAnim(next ? "on" : "off");
      });
    }
  };

  const progress = dragX !== null ? Math.max(0, Math.min(1, dragX / MAX_X)) : checked ? 1 : 0;

  const style: CSSProperties & { "--lg-p"?: string; "--lg-x"?: string } = {
    "--lg-p": String(progress),
  };
  if (dragX !== null) {
    style["--lg-x"] = `${dragX}px`;
  }

  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={ariaLabel}
      aria-labelledby={ariaLabelledBy}
      className={className ? `switch ${className}` : "switch"}
      data-pressed={pressed ? "true" : undefined}
      data-dragging={dragX !== null ? "true" : undefined}
      data-anim={anim ?? undefined}
      style={style}
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        e.currentTarget.setPointerCapture(e.pointerId);
        startRef.current = {
          x: e.clientX,
          base: checked ? MAX_X : 0,
          moved: false,
        };
        setAnim(null);
        setPressed(true);
      }}
      onPointerMove={(e) => {
        const s = startRef.current;
        if (!s) return;
        const dx = e.clientX - s.x;
        if (Math.abs(dx) > 3) s.moved = true;
        if (s.moved) {
          const clamped = Math.max(-1.5, Math.min(MAX_X + 1.5, s.base + dx));
          setDragX(clamped);
        }
      }}
      onPointerUp={(e) => {
        const s = startRef.current;
        if (!s) return;
        if (e.currentTarget.hasPointerCapture(e.pointerId)) {
          e.currentTarget.releasePointerCapture(e.pointerId);
        }
        startRef.current = null;
        setPressed(false);
        if (s.moved) {
          const finalX = dragX ?? s.base;
          const next = finalX >= MAX_X / 2;
          setDragX(null);
          suppressClickRef.current = true;
          if (next !== checked) {
            onChange();
          }
        } else {
          setDragX(null);
        }
      }}
      onPointerCancel={() => {
        startRef.current = null;
        setPressed(false);
        setDragX(null);
      }}
      onClick={() => {
        if (suppressClickRef.current) {
          suppressClickRef.current = false;
          return;
        }
        const next = !checked;
        playToggleAnim(next);
        onChange();
      }}
      onAnimationEnd={(e) => {
        if (e.animationName === "lg-toggle-on" || e.animationName === "lg-toggle-off") {
          setAnim(null);
        }
      }}
    >
      <span className="switch-track-on" aria-hidden="true" />
      <i aria-hidden="true" />
    </button>
  );
}
