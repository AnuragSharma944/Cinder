import { useCallback, useState } from "react";
import { SettingsProvider } from "./settings";
import { LibraryProvider } from "./library";
import { ProfileProvider } from "./profile";
import { UpdateProvider } from "./updates";
import TitleBar from "./components/TitleBar";
import UpdateToast from "./components/UpdateToast";
import StartupSplash from "./components/StartupSplash";
import Home from "./pages/Home";
import Catalogue from "./pages/Catalogue";
import Library from "./pages/Library";
import GamePage from "./pages/GamePage";
import Settings from "./pages/Settings";
import Profile from "./pages/Profile";
import Stub from "./pages/Stub";
import type { Page, Route } from "./types";

export default function App() {
  // A tiny history stack powers the back and forward buttons.
  const [stack, setStack] = useState<Route[]>([{ page: "home" }]);
  const [idx, setIdx] = useState(0);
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
        />
      );
      break;
    case "settings":
      page = <Settings initialSection={route.section} />;
      break;
    case "profile":
      page = <Profile openGame={openGame} />;
      break;
    default:
      page = <Stub route={route} />;
  }

  return (
    <SettingsProvider>
      <ProfileProvider>
      <LibraryProvider>
      <UpdateProvider>
        <TitleBar
          route={route}
          go={go}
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
          key={route.page + (route.gameId ?? "") + (route.appId ?? "") + (route.igdbId ?? "") + (route.rawgId ?? "")}
        >
          {page}
        </main>
        <StartupSplash />
      </UpdateProvider>
      </LibraryProvider>
      </ProfileProvider>
    </SettingsProvider>
  );
}
