// Sample data for step 1. Real artwork and metadata (Steam, SteamGridDB, IGDB)
// replace this later. `colors` stand in for artwork.
export interface Game {
  id: string;
  title: string;
  developer: string;
  blurb: string;
  colors: [string, string];
}

export const GAMES: Game[] = [
  { id: "god-of-war", title: "God of War", developer: "Santa Monica Studio", blurb: "Kratos and Atreus journey through the realm of Norse gods.", colors: ["#4aa3a0", "#10282f"] },
  { id: "cyberpunk-2077", title: "Cyberpunk 2077", developer: "CD PROJEKT RED", blurb: "An open-world action RPG set in Night City.", colors: ["#f2c14e", "#7a1f1f"] },
  { id: "elden-ring", title: "Elden Ring", developer: "FromSoftware", blurb: "An action RPG set in the Lands Between.", colors: ["#a08a3a", "#14110a"] },
  { id: "hades", title: "Hades", developer: "Supergiant Games", blurb: "A rogue-like dungeon crawler through the Underworld.", colors: ["#8f7cf0", "#1a1840"] },
  { id: "rdr2", title: "Red Dead Redemption 2", developer: "Rockstar Games", blurb: "An open-world western adventure.", colors: ["#d46a6a", "#2b1010"] },
  { id: "silent-hill-2", title: "Silent Hill 2", developer: "Bloober Team", blurb: "A survival horror remake set in a fog-covered town.", colors: ["#7d8b92", "#1f272c"] },
  { id: "celeste", title: "Celeste", developer: "Maddy Makes Games", blurb: "A precision platformer about climbing a mountain.", colors: ["#d46a9a", "#2b1030"] },
  { id: "hollow-knight", title: "Hollow Knight", developer: "Team Cherry", blurb: "A hand-drawn action adventure in a ruined bug kingdom.", colors: ["#3a4a6a", "#0b0f1f"] },
];

export const FEATURED = GAMES.slice(0, 5);
