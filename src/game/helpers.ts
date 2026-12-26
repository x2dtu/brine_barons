import { type Sq, neighbors, canPass } from "./board";
import {
  boardFor, inStorm, shipAt, handTotal, pendingActors, rulesFor, shipsOf, hasCards, buildSpots, canDig, canTrade,
  attackProblem, portIsland, islandsOf,
} from "./engine";
import type { Target } from "./types";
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

/**
 * True when the active player (the viewer) has nothing useful left this turn: no moves, builds, upgrades,
 * stash, attacks, threats, trades, digs or market swaps. Used to make "End turn" stand out.
 */
export function nothingLeft(v: GameView): boolean {
  const me = v.you;
  const T = v.turn;
  if (v.phase !== "play" || T.player !== me || v.pending) return false;
  const P = v.players[me];
  const hand = P.hand;
  if (!hand) return false;
  const R = rulesFor(v);
  const ships = shipsOf(v, me);
  if (T.shipless && !T.shipless.acquired) {
    if (!T.shipless.rolled) return false;
    return !hasCards(hand, R.costs.ship) && hand.gold < R.shiplessGold && P.infamyCards < 1 && islandsOf(v, me).length === 0;
  }
  if (T.rolled === null) return false;
  if (hand.gold >= R.stashGold) return false;
  if (ships.length < R.maxShips && hasCards(hand, R.costs.ship) && buildSpots(v, me).length) return false;
  const board = boardFor(v.mapId);
  for (const s of ships) {
    if (s.cannons < R.maxCannons && hasCards(hand, R.costs.cannon)) return false;
    if (s.masts < R.maxMasts && hasCards(hand, R.costs.mast)) return false;
    if (s.lives < R.maxLives && hasCards(hand, R.costs.life)) return false;
    if (movesLeft(v, s) > 0 && reachable(v, s).size > 0) return false;
    if (v.digs.some((_, i) => canDig(v, s, i))) return false;
    const k = portIsland(v, s.sq);
    if (k && board.islands[k].kind === "merchant" && !inStorm(v.storm, s.sq) && handTotal(hand) >= 2) return false;
    const targets: Target[] = [];
    if (k && board.islands[k].kind === "resource") targets.push({ kind: "island", key: k });
    for (const o of v.ships) if (o.owner !== me) targets.push({ kind: "ship", id: o.id });
    for (const t of targets) {
      if (!attackProblem(v, me, s.id, t)) return false;
      if (t.kind === "ship" || v.owners[t.key] != null) if (!attackProblem(v, me, s.id, t, true)) return false;
    }
  }
  const cards = handTotal(hand);
  for (let i = 0; i < v.players.length; i++) if (i !== me && canTrade(v, me, i) && (cards > 0 || v.players[i].cards > 0)) return false;
  return true;
}
