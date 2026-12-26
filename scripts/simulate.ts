// AI-only games: catches illegal states, stuck turns and games that never end, and prints stats.
// Usage: npm run simulate [games] [-- --players N]
import { createGame, applyAction, actingPlayers, viewFor, clampSettings, boardFor, MAX_TURNS, handTotal } from "../src/game/engine";
import { isSea } from "../src/game/board";
import { chooseAction } from "../src/game/ai";
import { RESOURCES, type GameState } from "../src/game/types";

const args = process.argv.slice(2);
const games = Number(args.find((a) => /^\d+$/.test(a)) ?? 200);
const pi = args.indexOf("--players");
const fixedPlayers = pi >= 0 ? Number(args[pi + 1]) : null;

function check(s: GameState): string | null {
  const board = boardFor(s.mapId);
  const seen = new Set<number>();
  for (const x of s.ships) {
    if (!isSea(board, x.sq)) return `ship ${x.id} on land`;
    if (seen.has(x.sq)) return `two ships on one square`;
    seen.add(x.sq);
    if (x.lives < 1 || x.lives > 3 || x.cannons > 2 || x.masts > 2) return `ship ${x.id} out of range`;
  }
  for (const p of s.players) for (const r of RESOURCES) if (p.hand[r] < 0) return `negative ${r}`;
  for (let p = 0; p < s.players.length; p++) if (s.ships.filter((x) => x.owner === p).length > 3) return "too many ships";
  return null;
}

let wins: Record<string, number> = {};
let capped = 0, totalTurns = 0, actions = 0;
const t0 = Date.now();
for (let g = 0; g < games; g++) {
  const n = fixedPlayers ?? 2 + (g % 5);
  const s = createGame(Array.from({ length: n }, (_, i) => ({ name: `P${i}`, kind: "ai" as const })), clampSettings({}), 1000 + g);
  let steps = 0;
  while (s.phase !== "over") {
    const [p] = actingPlayers(s);
    const a = chooseAction(viewFor(s, p));
    if (!a) throw new Error(`game ${g}: no action for P${p}\n${s.log.slice(-8).map((e) => e.text).join("\n")}`);
    const err = applyAction(s, p, a);
    if (err) throw new Error(`game ${g}: P${p} ${JSON.stringify(a)} -> ${err}\n${s.log.slice(-8).map((e) => e.text).join("\n")}`);
    const bad = check(s);
    if (bad) throw new Error(`game ${g}: ${bad}`);
    if (++steps > 200_000) throw new Error(`game ${g}: too many steps`);
  }
  actions += steps;
  totalTurns += s.turnCount;
  if (s.turnCount >= MAX_TURNS) capped++;
  const key = `${n}p seat${s.winner}`;
  wins[key] = (wins[key] ?? 0) + 1;
  void handTotal;
}
console.log(`${games} games, ${((Date.now() - t0) / 1000).toFixed(1)}s, avg ${(totalTurns / games).toFixed(1)} turns, ${(actions / games).toFixed(0)} actions/game, ${capped} hit the turn cap`);
console.log(Object.entries(wins).sort().map(([k, v]) => `${k}: ${v}`).join("  "));
