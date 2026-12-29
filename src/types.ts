export type Page =
  | "home"
  | "catalogue"
  | "library"
  | "downloads"
  | "settings"
  | "profile"
  | "friends"
  | "friend"
  | "search"
  | "game";

export type SettingsSection = "appearance" | "integrations" | "sources" | "saves" | "account" | "updates";

export interface Route {
  page: Page;
  gameId?: string; // a game in your library
  appId?: number; // a Steam store game you do not own (from Catalogue or search)
  igdbId?: number; // a game from IGDB (any store)
  rawgId?: number; // a game from RAWG (any store)
  friendUid?: string; // an accepted friend's showcase profile
  from?: Page; // the tab a game page was opened from, so the nav keeps it selected
  section?: SettingsSection; // optional deep-link into a Settings section
}
