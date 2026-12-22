import type { SVGProps } from "react";

const base: SVGProps<SVGSVGElement> = {
  width: 16,
  height: 16,
  viewBox: "0 0 24 24",
  fill: "none",
  stroke: "currentColor",
  strokeWidth: 2.4,
  strokeLinecap: "round",
  strokeLinejoin: "round",
  "aria-hidden": true,
};

export const ChevronLeft = () => (
  <svg {...base}><path d="M15 5l-7 7 7 7" /></svg>
);
export const ChevronRight = () => (
  <svg {...base}><path d="M9 5l7 7-7 7" /></svg>
);
export const SearchIcon = () => (
  <svg {...base}><circle cx="11" cy="11" r="7" /><path d="M21 21l-4-4" /></svg>
);
export const HomeIcon = () => (
  <svg {...base} fill="currentColor" stroke="none"><path d="M12 3l9 8h-3v9h-5v-6h-2v6H6v-9H3z" /></svg>
);
export const FriendsIcon = () => (
  <svg {...base} width={18} height={18} strokeWidth={2}>
    <circle cx="9" cy="8" r="3.5" />
    <path d="M2.5 20c0-3.5 3-6 6.5-6s6.5 2.5 6.5 6" />
    <circle cx="17" cy="9" r="2.5" />
    <path d="M17 14c2.5 0 4.5 1.8 4.5 4.5" />
  </svg>
);
