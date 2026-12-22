import { tidy } from "../lib/format";
import ArtBox from "./ArtBox";

interface Props {
  title: string;
  urls?: string[]; // image addresses to try, best first
  favorite?: boolean;
  away?: boolean;
  chip?: string;
  onClick: () => void;
}

export default function Poster({ title, urls, favorite, away, chip, onClick }: Props) {
  return (
    <button className={"poster" + (away ? " away" : "")} onClick={onClick}>
      <ArtBox urls={urls ?? []} seed={title} aspect={2 / 3} />
      {favorite && <span className="glass round heart" aria-label="Favorite">&#9829;</span>}
      {chip && <span className="glass pill chip">{chip}</span>}
      <span className="glass pill tag">{tidy(title)}</span>
    </button>
  );
}
