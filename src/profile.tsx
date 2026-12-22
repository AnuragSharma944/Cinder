import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from "react";
import {
  DEFAULT_PROFILE,
  clearProfileImage,
  getProfile,
  getProfileImage,
  saveProfile,
  saveProfileImage,
  setUseAvatarAsBanner,
  type ImageKind,
  type LocalProfile,
} from "./lib/api";
import { googleSyncProfile } from "./lib/google";
import { useSettings } from "./settings";

interface Ctx {
  profile: LocalProfile;
  avatarUrl: string | null; // your picture, ready to show
  bannerUrl: string | null;
  reload: () => Promise<void>;
  save: (displayName: string, bio: string, accentColor: string) => Promise<void>;
  setImage: (kind: ImageKind, dataUrl: string) => Promise<void>;
  clearImage: (kind: ImageKind) => Promise<void>;
  setAvatarAsBanner: (value: boolean) => Promise<void>;
}
const ProfileContext = createContext<Ctx | null>(null);

// The profile lives in the local database (not the browser), so it survives reinstalling
// the UI and can later be linked to a cloud account.
export function ProfileProvider({ children }: { children: ReactNode }) {
  const { settings } = useSettings();
  const [profile, setProfile] = useState<LocalProfile>(DEFAULT_PROFILE);
  const [avatarUrl, setAvatarUrl] = useState<string | null>(null);
  const [bannerUrl, setBannerUrl] = useState<string | null>(null);

  useEffect(() => {
    let off = false;
    (async () => {
      try {
        const p = await getProfile();
        // One-time import of a profile saved by an earlier version (browser storage).
        const legacy =
          settings.profileName !== "Player" ||
          settings.profileBio !== "" ||
          settings.profileColor !== "#0a84ff";
        const isDefault = p.displayName === "Player" && p.bio === "" && p.accentColor === "#0a84ff";
        if (legacy && isDefault) {
          const migrated = await saveProfile(settings.profileName, settings.profileBio, settings.profileColor);
          if (!off) setProfile(migrated);
        } else if (!off) {
          setProfile(p);
        }
        // Populate default name/avatar from Google once if user hasn't customized them yet.
        const needsGoogleDefault =
          p.displayName === "Player" || !p.displayName.trim() || !p.avatarPath;
        if (needsGoogleDefault) {
          googleSyncProfile()
            .then((synced) => !off && setProfile(synced))
            .catch(() => {});
        }
      } catch {
        /* keep the default until the backend answers */
      }
    })();
    return () => {
      off = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Load the picture files whenever the profile changes.
  useEffect(() => {
    let off = false;
    getProfileImage("avatar")
      .then((u) => !off && setAvatarUrl(u))
      .catch(() => !off && setAvatarUrl(null));
    getProfileImage("banner")
      .then((u) => !off && setBannerUrl(u))
      .catch(() => !off && setBannerUrl(null));
    return () => {
      off = true;
    };
  }, [profile.avatarPath, profile.bannerPath, profile.updatedAt]);

  const reload = useCallback(async () => {
    try {
      setProfile(await getProfile());
    } catch {
      /* ignore */
    }
  }, []);
  const save = useCallback(async (displayName: string, bio: string, accentColor: string) => {
    setProfile(await saveProfile(displayName, bio, accentColor));
  }, []);
  const setImage = useCallback(async (kind: ImageKind, dataUrl: string) => {
    setProfile(await saveProfileImage(kind, dataUrl));
  }, []);
  const clearImage = useCallback(async (kind: ImageKind) => {
    setProfile(await clearProfileImage(kind));
  }, []);
  const setAvatarAsBanner = useCallback(async (value: boolean) => {
    setProfile(await setUseAvatarAsBanner(value));
  }, []);

  return (
    <ProfileContext.Provider
      value={{ profile, avatarUrl, bannerUrl, reload, save, setImage, clearImage, setAvatarAsBanner }}
    >
      {children}
    </ProfileContext.Provider>
  );
}

export function useProfile(): Ctx {
  const ctx = useContext(ProfileContext);
  if (!ctx) throw new Error("useProfile must be used inside ProfileProvider");
  return ctx;
}
