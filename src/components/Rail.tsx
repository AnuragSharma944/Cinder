import { useEffect, useRef, useState, type ReactNode } from "react";
import { ChevronLeft, ChevronRight } from "./Icons";

// A horizontal row of cards with a title and previous/next buttons
// (no scroll bar).
export default function Rail({
  title,
  className,
  variant = "home",
  children,
}: {
  title: string;
  className: string; // the scrolling row's own class: "shelf" or "rail"
  variant?: "home" | "page";
  children: ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [canLeft, setCanLeft] = useState(false);
  const [canRight, setCanRight] = useState(false);

  const update = () => {
    const el = ref.current;
    if (!el) return;
    setCanLeft(el.scrollLeft > 4);
    setCanRight(el.scrollLeft + el.clientWidth < el.scrollWidth - 4);
  };

  useEffect(() => {
    update();
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  useEffect(update, [children]);

  const scroll = (dir: number) => {
    const el = ref.current;
    if (el) el.scrollBy({ left: dir * el.clientWidth * 0.85, behavior: "smooth" });
  };

  return (
    <section>
      <div className={"rail-head rail-head--" + variant}>
        <h2 className="rail-h">{title}</h2>
        <div className="rail-arrows">
          <button className="glass round" aria-label={`Scroll ${title} left`} disabled={!canLeft} onClick={() => scroll(-1)}>
            <ChevronLeft />
          </button>
          <button className="glass round" aria-label={`Scroll ${title} right`} disabled={!canRight} onClick={() => scroll(1)}>
            <ChevronRight />
          </button>
        </div>
      </div>
      <div ref={ref} className={className} onScroll={update}>
        {children}
      </div>
    </section>
  );
}
