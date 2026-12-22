import { getCurrentWindow } from "@tauri-apps/api/window";

// The same UI also runs in a plain browser (`npm run dev`), where there is no
// native window to control. These helpers quietly do nothing there.
export const inTauri = () =>
  typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

export function closeWindow(): void {
  if (inTauri()) void getCurrentWindow().close();
}
export function minimizeWindow(): void {
  if (inTauri()) void getCurrentWindow().minimize();
}
export function toggleMaximizeWindow(): void {
  if (inTauri()) void getCurrentWindow().toggleMaximize();
}
