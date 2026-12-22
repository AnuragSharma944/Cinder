import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  onUpdateProgress,
  updateCheck,
  updateInstall,
  updateStatus,
  type UpdateInfo,
  type UpdateProgress,
  type UpdateStatus,
} from "./lib/updater";
import { useSettings } from "./settings";
import { inTauri } from "./lib/window";

interface Ctx {
  status: UpdateStatus | null;
  info: UpdateInfo | null;
  progress: UpdateProgress | null;
  busy: "check" | "install" | null;
  error: string | null;
  hasUpdate: boolean;
  toastVisible: boolean;
  check: () => Promise<void>;
  install: () => Promise<void>;
  dismissToast: () => void;
}

const UpdateContext = createContext<Ctx | null>(null);

export function UpdateProvider({ children }: { children: ReactNode }) {
  const { settings } = useSettings();
  const [status, setStatus] = useState<UpdateStatus | null>(null);
  const [info, setInfo] = useState<UpdateInfo | null>(null);
  const [progress, setProgress] = useState<UpdateProgress | null>(null);
  const [busy, setBusy] = useState<"check" | "install" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [dismissedVersion, setDismissedVersion] = useState<string | null>(null);
  const autoChecked = useRef(false);

  useEffect(() => {
    if (!inTauri()) return;
    updateStatus()
      .then(setStatus)
      .catch(() => {});
  }, []);

  useEffect(() => {
    if (!inTauri()) return;
    let active = true;
    let stop: (() => void) | undefined;
    onUpdateProgress((p) => {
      if (active) setProgress(p);
    }).then((fn) => {
      if (active) stop = fn;
      else fn();
    });
    return () => {
      active = false;
      stop?.();
    };
  }, []);

  const check = useCallback(async () => {
    if (!inTauri()) return;
    setError(null);
    setBusy("check");
    try {
      const res = await updateCheck();
      setInfo(res);
      if (res.status === "available" && res.version && res.version !== dismissedVersion) {
        setDismissedVersion(null);
      }
    } catch (e) {
      setError(String(e instanceof Error ? e.message : e));
    } finally {
      setBusy(null);
    }
  }, [dismissedVersion]);

  // One silent startup check when enabled and a signed release endpoint is configured.
  useEffect(() => {
    if (autoChecked.current || !status?.configured || !settings.autoCheckUpdates) return;
    autoChecked.current = true;
    updateCheck()
      .then((res) => setInfo(res))
      .catch(() => {});
  }, [status?.configured, settings.autoCheckUpdates]);

  const install = useCallback(async () => {
    if (!inTauri()) return;
    setError(null);
    setProgress({ downloaded: 0, total: null });
    setBusy("install");
    try {
      await updateInstall();
    } catch (e) {
      setError(String(e instanceof Error ? e.message : e));
      setBusy(null);
    }
  }, []);

  const hasUpdate = info?.status === "available" && Boolean(info.version);
  const toastVisible = hasUpdate && info?.version !== dismissedVersion;
  const dismissToast = useCallback(() => {
    if (info?.version) setDismissedVersion(info.version);
  }, [info?.version]);

  return (
    <UpdateContext.Provider
      value={{
        status,
        info,
        progress,
        busy,
        error,
        hasUpdate,
        toastVisible,
        check,
        install,
        dismissToast,
      }}
    >
      {children}
    </UpdateContext.Provider>
  );
}

export function useUpdates(): Ctx {
  const ctx = useContext(UpdateContext);
  if (!ctx) throw new Error("useUpdates must be used inside UpdateProvider");
  return ctx;
}
