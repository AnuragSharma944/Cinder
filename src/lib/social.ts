import { invoke } from "@tauri-apps/api/core";
import { inTauri } from "./window";

export interface SocialUser {
  uid: string;
  username: string;
  usernameLocked: boolean;
  displayName: string;
  avatar?: string | null;
  accentColor: string;
  relation: "self" | "friend" | "incoming" | "outgoing" | "none" | string;
}

export interface ShowcaseGame {
  title: string;
  playtimeSecs: number;
  cover?: string | null;
}

export interface FriendSummary {
  uid: string;
  username: string;
  displayName: string;
  avatar?: string | null;
  accentColor: string;
  nowPlaying?: string | null;
  totalPlaytimeSecs: number;
  updatedAt: number;
}

export interface SocialOverview {
  me: SocialUser;
  friends: FriendSummary[];
  incoming: SocialUser[];
  outgoing: SocialUser[];
}

export interface FriendProfileData {
  uid: string;
  username: string;
  displayName: string;
  avatar?: string | null;
  banner?: string | null;
  accentColor: string;
  bio: string;
  nowPlaying?: string | null;
  totalPlaytimeSecs: number;
  gamesCount: number;
  installedCount: number;
  favoritesCount: number;
  favoriteGames: ShowcaseGame[];
  topGames: ShowcaseGame[];
  updatedAt: number;
}

export interface UsernameCheck {
  username: string;
  valid: boolean;
  available: boolean;
  reason?: string | null;
}

const needDesktop = () => Promise.reject(new Error("Friends work in the desktop app."));

export const socialInit = (): Promise<SocialUser> =>
  inTauri() ? invoke<SocialUser>("social_init") : needDesktop();

export const socialCheckUsername = (username: string): Promise<UsernameCheck> =>
  inTauri() ? invoke<UsernameCheck>("social_check_username", { username }) : needDesktop();

export const socialClaimUsername = (username: string): Promise<SocialUser> =>
  inTauri() ? invoke<SocialUser>("social_claim_username", { username }) : needDesktop();

export const socialSyncShowcase = (payload: {
  nowPlaying: string | null;
  favoriteGames: ShowcaseGame[];
  topGames: ShowcaseGame[];
  totalPlaytimeSecs: number;
  gamesCount: number;
  installedCount: number;
  favoritesCount: number;
}): Promise<void> =>
  inTauri() ? invoke<void>("social_sync_showcase", payload) : Promise.resolve();

export const socialSearchUser = (username: string): Promise<SocialUser | null> =>
  inTauri() ? invoke<SocialUser | null>("social_search_user", { username }) : Promise.resolve(null);

export const socialSendRequest = (targetUid: string): Promise<void> =>
  inTauri() ? invoke<void>("social_send_request", { targetUid }) : needDesktop();

export const socialRespondRequest = (fromUid: string, accept: boolean): Promise<void> =>
  inTauri() ? invoke<void>("social_respond_request", { fromUid, accept }) : needDesktop();

export const socialRemoveFriend = (friendUid: string): Promise<void> =>
  inTauri() ? invoke<void>("social_remove_friend", { friendUid }) : needDesktop();

export const socialOverview = (): Promise<SocialOverview> =>
  inTauri() ? invoke<SocialOverview>("social_overview") : needDesktop();

export const socialFriendProfile = (friendUid: string): Promise<FriendProfileData> =>
  inTauri() ? invoke<FriendProfileData>("social_friend_profile", { friendUid }) : needDesktop();
