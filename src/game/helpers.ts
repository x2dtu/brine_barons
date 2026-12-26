import { type Sq, neighbors, canPass } from "./board";
import { boardFor, inStorm, shipAt, handTotal, pendingActors } from "./engine";
import type { GameView, Ship } from "./types";

export interface Reach {
  steps: number;
  crossings: number;
  path: Sq[];
}

/** Moves left for a ship this turn (mast moves + shared pool), or 0 if it can't sail. */
export function movesLeft(v: GameView, ship: Ship): number {
  const T = v.turn;
  if (T.rolled === null || T.frozen.includes(ship.id) || T.mastLeft[ship.id] === undefined) return 0;
  return T.mastLeft[ship.id] + T.pool;
}

/** Squares a ship can reach this turn: fewest steps, then fewest storm-border crossings (2 cards each). */
export function reachable(v: GameView, ship: Ship): Map<Sq, Reach> {
  const board = boardFor(v.mapId);
  const budget = movesLeft(v, ship);
  const cards = v.players[ship.owner].hand ? handTotal(v.players[ship.owner].hand!) : 0;
  const out = new Map<Sq, Reach>();
  const best = new Map<Sq, Reach>([[ship.sq, { steps: 0, crossings: 0, path: [] }]]);
  let frontier = [ship.sq];
  for (let step = 1; step <= budget && frontier.length; step++) {
    const next: Sq[] = [];
    for (const x of frontier) {
      const cur = best.get(x)!;
      for (const y of neighbors(x)) {
        if (!canPass(board, x, y) || shipAt(v, y)) continue;
        const crossings = cur.crossings + (inStorm(v.storm, x) !== inStorm(v.storm, y) ? 1 : 0);
        if (crossings * 2 > cards) continue;
        const prev = best.get(y);
        if (prev && (prev.steps < step || (prev.steps === step && prev.crossings <= crossings))) continue;
        const r = { steps: step, crossings, path: [...cur.path, y] };
        if (!prev || prev.steps === step) { if (!prev) next.push(y); }
        best.set(y, r);
        out.set(y, r);
      }
    }
    frontier = next;
  }
  return out;
}

export const RES_ICON: Record<string, string> = { wood: "🪵", iron: "⛓️", rum: "🍾", gold: "🪙" };

/** Seats the game is waiting on, from a view. */
export function actorsOf(v: GameView): number[] {
  if (v.phase === "over") return [];
  if (v.phase === "pick") return [v.pick.order[v.pick.idx]];
  if (v.pending) return pendingActors(v.pending);
  return [v.turn.player];
}
