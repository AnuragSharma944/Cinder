import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";

export type NotifKind = "download_done" | "download_error" | "friend_request" | "info";

export interface AppNotification {
  id: string;
  kind: NotifKind;
  title: string;
  body: string;
  createdAt: number;
  read: boolean;
  dedupeKey?: string;
  openPath?: string;
  openSelect?: boolean;
}

interface PushInput {
  kind: NotifKind;
  title: string;
  body: string;
  dedupeKey?: string;
  openPath?: string;
  openSelect?: boolean;
}

interface Ctx {
  items: AppNotification[];
  unreadCount: number;
  open: boolean;
  setOpen: (v: boolean) => void;
  push: (n: PushInput) => void;
  markAllRead: () => void;
  removeOne: (id: string) => void;
  clearAll: () => void;
}

const STORAGE_KEY = "cinder.notifications.v1";
const MAX_ITEMS = 30;
const NotifContext = createContext<Ctx | null>(null);

function loadStored(): AppNotification[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.slice(0, MAX_ITEMS) : [];
  } catch {
    return [];
  }
}

export function NotificationsProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<AppNotification[]>(loadStored);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(items.slice(0, MAX_ITEMS)));
    } catch {
      /* ignore quota errors */
    }
  }, [items]);

  const push = useCallback((n: PushInput) => {
    setItems((prev) => {
      if (n.dedupeKey && prev.some((x) => x.dedupeKey === n.dedupeKey)) {
        return prev;
      }
      const next: AppNotification = {
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        kind: n.kind,
        title: n.title,
        body: n.body,
        createdAt: Date.now(),
        read: false,
        dedupeKey: n.dedupeKey,
        openPath: n.openPath,
        openSelect: n.openSelect,
      };
      return [next, ...prev].slice(0, MAX_ITEMS);
    });
  }, []);

  const markAllRead = useCallback(() => {
    setItems((prev) => prev.map((x) => (x.read ? x : { ...x, read: true })));
  }, []);

  const removeOne = useCallback((id: string) => {
    setItems((prev) => prev.filter((x) => x.id !== id));
  }, []);

  const clearAll = useCallback(() => {
    setItems([]);
  }, []);

  const unreadCount = useMemo(() => items.filter((x) => !x.read).length, [items]);

  return (
    <NotifContext.Provider
      value={{ items, unreadCount, open, setOpen, push, markAllRead, removeOne, clearAll }}
    >
      {children}
    </NotifContext.Provider>
  );
}

export function useNotifications(): Ctx {
  const ctx = useContext(NotifContext);
  if (!ctx) throw new Error("useNotifications must be used inside NotificationsProvider");
  return ctx;
}
