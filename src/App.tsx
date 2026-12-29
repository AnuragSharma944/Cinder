import { useCallback, useState } from "react";
import { SettingsProvider } from "./settings";
import { LibraryProvider } from "./library";
import { ProfileProvider } from "./profile";
import { UpdateProvider } from "./updates";
import { SocialProvider, useSocial } from "./social";
import { NotificationsProvider } from "./notifications";
import { DownloadsProvider } from "./downloads";
import TitleBar from "./components/TitleBar";
import UpdateToast from "./components/UpdateToast";
import StartupSplash from "./components/StartupSplash";
import FriendsDrawer from "./components/FriendsDrawer";
import UsernameDialog from "./components/UsernameDialog";
import Home from "./pages/Home";
import Catalogue from "./pages/Catalogue";
import Library from "./pages/Library";
import GamePage from "./pages/GamePage";
import Settings from "./pages/Settings";
import Profile from "./pages/Profile";
import FriendsPage from "./pages/FriendsPage";
import FriendProfile from "./pages/FriendProfile";
import SearchPage from "./pages/SearchPage";
import Downloads from "./pages/Downloads";
import Stub from "./pages/Stub";
import type { Page, Route } from "./types";

function SocialOverlays({ go }: { go: (r: Route) => void }) {
  const { drawerOpen, setDrawerOpen, usernameModalOpen, setUsernameModalOpen } = useSocial();
  return (
    <>
      {drawerOpen && (
        <FriendsDrawer
          onClose={() => setDrawerOpen(false)}
          onOpenFriend={(uid) => go({ page: "friend", friendUid: uid })}
          onOpenFull={() => go({ page: "friends" })}
          onGoAccount={() => go({ page: "settings", section: "account" })}
        />
      )}
      {usernameModalOpen && (
        <UsernameDialog onClose={() => setUsernameModalOpen(false)} />
      )}
    </>
  );
}

export default function App() {
  // A tiny history stack powers the back and forward buttons.
  const [stack, setStack] = useState<Route[]>([{ page: "home" }]);
  const [idx, setIdx] = useState(0);
  const [searchQuery, setSearchQuery] = useState("");
  const route = stack[idx];

  const go = useCallback(
    (r: Route) => {
      setStack((s) => [...s.slice(0, idx + 1), r]);
      setIdx((i) => i + 1);
    },
    [idx]
  );

  // Game pages remember which tab they were opened from.
  const from: Page = route.page === "game" ? route.from ?? "home" : route.page;
  const openGame = (id: string) => go({ page: "game", gameId: id, from });
  const openApp = (id: number) => go({ page: "game", appId: id, from });
  const openIgdb = (id: number) => go({ page: "game", igdbId: id, from });
  const openRawg = (id: number) => go({ page: "game", rawgId: id, from });
  const back = () => setIdx((i) => Math.max(0, i - 1));
  const forward = () => setIdx((i) => Math.min(stack.length - 1, i + 1));

  let page;
  switch (route.page) {
    case "home":
      page = <Home openGame={openGame} openApp={openApp} go={go} />;
      break;
    case "catalogue":
      page = (
        <Catalogue
          openGame={openGame}
          openApp={openApp}
          openIgdb={openIgdb}
          openRawg={openRawg}
          onSetup={() => go({ page: "settings", section: "integrations" })}
        />
      );
      break;
    case "library":
      page = <Library openGame={openGame} />;
      break;
    case "game":
      page = (
        <GamePage
          gameId={route.gameId}
          appId={route.appId}
          igdbId={route.igdbId}
          rawgId={route.rawgId}
          onBack={back}
          onOpenSettings={() => go({ page: "settings", section: "integrations" })}
          onOpenSources={() => go({ page: "settings", section: "sources" })}
          onOpenDownloads={() => go({ page: "downloads" })}
        />
      );
      break;
    case "settings":
      page = <Settings initialSection={route.section} />;
      break;
    case "profile":
      page = <Profile openGame={openGame} />;
      break;
    case "friends":
      page = (
        <FriendsPage
          onOpenFriend={(uid) => go({ page: "friend", friendUid: uid, from: "friends" })}
          onGoAccount={() => go({ page: "settings", section: "account" })}
        />
      );
      break;
    case "friend":
      page = <FriendProfile friendUid={route.friendUid ?? ""} onBack={back} />;
      break;
    case "search":
      page = (
        <SearchPage
          query={searchQuery}
          openGame={openGame}
          openApp={openApp}
          openIgdb={openIgdb}
          openRawg={openRawg}
        />
      );
      break;
    case "downloads":
      page = <Downloads />;
      break;
    default:
      page = <Stub route={route} />;
  }

  return (
    <SettingsProvider>
      <ProfileProvider>
      <LibraryProvider>
      <SocialProvider>
      <NotificationsProvider>
      <DownloadsProvider>
      <UpdateProvider>
        <TitleBar
          route={route}
          go={go}
          searchQuery={searchQuery}
          onSearchQuery={setSearchQuery}
          openGame={openGame}
          openApp={openApp}
          openIgdb={openIgdb}
          openRawg={openRawg}
          back={back}
          forward={forward}
          canBack={idx > 0}
          canForward={idx < stack.length - 1}
        />
        <UpdateToast onView={() => go({ page: "settings", section: "updates" })} />
        <main
          className="page"
          key={route.page + (route.gameId ?? "") + (route.appId ?? "") + (route.igdbId ?? "") + (route.rawgId ?? "") + (route.friendUid ?? "")}
        >
          {page}
        </main>
        <SocialOverlays go={go} />
        <StartupSplash />
      </UpdateProvider>
      </DownloadsProvider>
      </NotificationsProvider>
      </SocialProvider>
      </LibraryProvider>
      </ProfileProvider>
    </SettingsProvider>
  );
}
