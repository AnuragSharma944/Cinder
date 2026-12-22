import type { Route } from "../types";

const NAMES: Record<string, string> = {
  catalogue: "Catalogue",
  downloads: "Downloads",
};

export default function Stub({ route }: { route: Route }) {
  return (
    <div className="page-pad stub">
      <h1>{NAMES[route.page] ?? route.page}</h1>
      <p>This page is built in a later step.</p>
    </div>
  );
}
