import { type Sq, neighbors, isSea, canPass, openEdge, rowOf, colOf } from "./board";
import {
  boardFor, rulesFor, inStorm, shipAt, shipsOf, islandsOf, buildSpots, canDig, attackProblem, winChance,
  hasCards, handTotal, canTrade, portIsland, pendingActors, targetOwner, adjacentOpen,
} from "./engine";
import { TREASURE_BY_ID } from "./treasure";
import { type Action, type GameView, type Hand, type Res, type Ship, type Target, type TreasureChoice, RESOURCES, emptyHand } from "./types";

/** Resource weights from what the AI wants to build next. */
function weights(v: GameView): Record<Res, number> {
  const me = v.you;
  const R = rulesFor(v);
  const hand = v.players[me].hand!;
  const want: Partial<Hand>[] = [];
  const ships = shipsOf(v, me);
  if (ships.length < R.maxShips) want.push(R.costs.ship);
  if (ships.some((x) => x.cannons < R.maxCannons)) want.push(R.costs.cannon);
  if (ships.some((x) => x.masts < 1)) want.push(R.costs.mast);
  const w: Record<Res, number> = { wood: 1, iron: 1, rum: 1, gold: 1.6 };
  for (const cost of want.slice(0, 2)) for (const r of RESOURCES) if ((cost[r] ?? 0) > hand[r]) w[r] += 1.2;
  return w;
}
const handValue = (h: Partial<Hand>, w: Record<Res, number>) => RESOURCES.reduce((t, r) => t + (h[r] ?? 0) * w[r], 0);

function cheapest(v: GameView, n: number): Res[] {
  const w = weights(v);
  const h = { ...v.players[v.you].hand! };
  const out: Res[] = [];
  for (let i = 0; i < n; i++) {
    const r = RESOURCES.filter((x) => h[x] > 0).sort((a, b) => w[a] - w[b])[0];
    if (!r) break;
    h[r]--;
    out.push(r);
  }
  return out;
}
const mostNeeded = (v: GameView): Res => {
  const w = weights(v);
  return [...RESOURCES].sort((a, b) => w[b] - w[a])[0];
};

/** Chance the attacker wins this fight. */
function fightOdds(v: GameView, ship: Ship, t: Target): number {
  if (t.kind === "ship") {
    const o = v.ships.find((x) => x.id === t.id);
    return o ? winChance(ship.cannons, o.cannons) : 0;
  }
  return winChance(ship.cannons, boardFor(v.mapId).islands[t.key].skulls);
}

/** Dijkstra from a ship over sea squares; crossing the storm border costs extra (and needs 2 cards). */
function paths(v: GameView, ship: Ship) {
  const board = boardFor(v.mapId);
  const cards = handTotal(v.players[ship.owner].hand ?? emptyHand());
  const dist = new Map<Sq, number>([[ship.sq, 0]]);
  const steps = new Map<Sq, number>([[ship.sq, 0]]);
  const crossings = new Map<Sq, number>([[ship.sq, 0]]);
  const prev = new Map<Sq, Sq>();
  const open: Sq[] = [ship.sq];
  while (open.length) {
    open.sort((a, b) => dist.get(a)! - dist.get(b)!);
    const x = open.shift()!;
    for (const y of neighbors(x)) {
      if (!canPass(board, x, y) || shipAt(v, y)) continue;
      const cross = inStorm(v.storm, x) !== inStorm(v.storm, y) ? 1 : 0;
      const cr = crossings.get(x)! + cross;
      if (cr * 2 > cards) continue;
      const d = dist.get(x)! + 1 + cross * 4;
      if (d < (dist.get(y) ?? Infinity)) {
        dist.set(y, d);
        steps.set(y, steps.get(x)! + 1);
        crossings.set(y, cr);
        prev.set(y, x);
        open.push(y);
      }
    }
  }
  const route = (to: Sq): Sq[] => {
    const out: Sq[] = [];
    for (let c = to; c !== ship.sq; c = prev.get(c)!) out.unshift(c);
    return out;
  };
  return { dist, steps, route };
}

interface Goal { sq: Sq; value: number }

function goals(v: GameView, ship: Ship): Goal[] {
  const board = boardFor(v.mapId);
  const me = v.you;
  const out: Goal[] = [];
  const add = (sq: Sq, value: number) => { if (value > 0) out.push({ sq, value }); };
  // Dig sites.
  for (const q of v.digs) {
    if (isSea(board, q)) { if (!shipAt(v, q) || shipAt(v, q) === ship) add(q, 3); }
    else for (const n of neighbors(q)) if (isSea(board, n) && openEdge(board, n, q)) add(n, 3);
  }
  // Islands to conquer.
  for (const isl of Object.values(board.islands)) {
    if (isl.kind !== "resource" || v.owners[isl.key] === me) continue;
    const p = winChance(ship.cannons, isl.skulls);
    const owner = v.owners[isl.key];
    if (owner !== null && v.turn.treaties.includes(owner)) continue;
    const val = (owner === null ? 5 : 6 + v.players[owner].score / 3) * p * (ship.lives >= 2 ? 1 : 0.4);
    for (const q of isl.ports) add(q, val);
  }
  // Enemy ships to fight.
  for (const o of v.ships) {
    if (o.owner === me || v.turn.treaties.includes(o.owner)) continue;
    const p = winChance(ship.cannons, o.cannons);
    if (p < 0.5 || ship.lives < 2) continue;
    const val = (o.lives === 1 ? 7 : 3) * p;
    for (const n of neighbors(o.sq)) if (isSea(board, n) && openEdge(board, n, o.sq)) add(n, val);
  }
  // Markets when holding a lot.
  if (handTotal(v.players[me].hand!) >= 6)
    for (const isl of Object.values(board.islands)) if (isl.kind === "merchant") for (const q of isl.ports) add(q, 2.5);
  return out;
}

function tollFor(v: GameView, ship: Ship, route: Sq[]): Res[] {
  let crossings = 0, pos = ship.sq;
  for (const q of route) { if (inStorm(v.storm, pos) !== inStorm(v.storm, q)) crossings++; pos = q; }
  return cheapest(v, crossings * 2);
}

const proposalsThisTurn = (v: GameView) => {
  let n = 0;
  for (let i = v.log.length - 1; i >= 0; i--) {
    const e = v.log[i];
    if (e.kind === "turn") break;
    if (e.kind === "trade" && e.who === v.you && e.text.includes("offers")) n++;
  }
  return n;
};

export function chooseAction(v: GameView): Action | null {
  const me = v.you;
  if (v.phase === "over") return null;
  if (v.phase === "pick") return v.pick.order[v.pick.idx] === me ? pickIsland(v) : null;
  if (v.pending) return pendingActors(v.pending).includes(me) ? answerPending(v) : null;
  if (v.turn.player !== me) return null;
  const T = v.turn;
  const R = rulesFor(v);
  const P = v.players[me];
  const hand = P.hand!;
  const ships = shipsOf(v, me);

  if (T.shipless && !T.shipless.acquired) {
    if (!T.shipless.rolled) return { type: "rollForShip" };
    if (hasCards(hand, R.costs.ship)) return { type: "acquireShip", method: "build" };
    if (hand.gold >= R.shiplessGold) return { type: "acquireShip", method: "gold" };
    if (P.infamyCards > 0) return { type: "acquireShip", method: "infamy" };
    const mine = islandsOf(v, me);
    if (mine.length >= 2) return { type: "acquireShip", method: "disown", island: mine[0] };
    return { type: "endTurn" };
  }

  if (hand.gold >= R.stashGold && P.score + 1 >= v.settings.winTarget) return { type: "stash" };
  // Build.
  if (ships.length < R.maxShips && hasCards(hand, R.costs.ship)) {
    const spots = buildSpots(v, me);
    if (spots.length) {
      const ports = spots.filter((q) => portIsland(v, q));
      return { type: "build", item: "ship", at: (ports[0] ?? spots[0]) };
    }
  }
  if (hand.gold >= R.stashGold) return { type: "stash" };
  const byLives = [...ships].sort((a, b) => b.lives - a.lives);
  const gun = byLives.find((x) => x.cannons < R.maxCannons);
  if (gun && hasCards(hand, R.costs.cannon)) return { type: "build", item: "cannon", ship: gun.id };
  const sail = byLives.find((x) => x.masts < R.maxMasts);
  if (T.rolled === null && sail && hasCards(hand, R.costs.mast)) return { type: "build", item: "mast", ship: sail.id };
  const hurt = ships.find((x) => x.lives === 1);
  if (hurt && hasCards(hand, R.costs.life)) return { type: "build", item: "life", ship: hurt.id };

  // Interactions where we stand.
  for (const x of ships) {
    for (let site = 0; site < v.digs.length; site++) if (canDig(v, x, site)) return { type: "dig", ship: x.id, site };
    const k = portIsland(v, x.sq);
    if (k && boardFor(v.mapId).islands[k].kind === "merchant" && !inStorm(v.storm, x.sq)) {
      const w = weights(v);
      const need = mostNeeded(v);
      const give = cheapest(v, 2);
      if (give.length === 2 && !give.includes(need) && w[need] > 1.6 && handValue({ [need]: 1 }, w) > give.reduce((t, r) => t + w[r], 0) * 0.6)
        return { type: "merchant", ship: x.id, give, get: need };
    }
  }
  for (const x of ships) {
    const targets: Target[] = [];
    const k = portIsland(v, x.sq);
    if (k && boardFor(v.mapId).islands[k].kind === "resource") targets.push({ kind: "island", key: k });
    for (const o of v.ships) if (o.owner !== me && adjacentOpen(v, x.sq, o.sq)) targets.push({ kind: "ship", id: o.id });
    for (const t of targets) {
      if (attackProblem(v, me, x.id, t)) continue;
      const p = fightOdds(v, x, t);
      const owner = targetOwner(v, t);
      const foe = t.kind === "ship" ? v.ships.find((o) => o.id === t.id)! : null;
      const go = t.kind === "island"
        ? (p >= 0.4 && x.lives >= 2) || p >= 0.58
        : (p >= 0.5 && x.lives >= 2) || p >= 0.72 || (foe!.lives === 1 && p >= 0.42 && x.lives >= 2);
      if (!go) continue;
      if (owner !== null && p >= 0.6 && v.players[owner].cards >= 2 && !attackProblem(v, me, x.id, t, true)) {
        const want = mostNeeded(v);
        return { type: "threaten", ship: x.id, target: t, demand: { ...emptyHand(), [want]: 2 } };
      }
      return { type: "attack", ship: x.id, target: t };
    }
  }
  // Ask for a card we're one short of.
  if (proposalsThisTurn(v) === 0) {
    const w = weights(v);
    const need = mostNeeded(v);
    const give = cheapest(v, 1)[0];
    if (give && give !== need && w[need] > w[give] + 0.5) {
      const partners = v.players.map((_, i) => i).filter((i) => i !== me && v.players[i].cards > 0 && canTrade(v, me, i));
      const offer = { give: { ...emptyHand(), [give]: 1 }, get: { ...emptyHand(), [need]: 1 } };
      if (partners.length > 1) return { type: "tableTrade", ...offer };
      if (partners.length) return { type: "proposeTrade", to: partners[0], ...offer };
    }
  }

  if (T.rolled === null && ships.length) return { type: "roll" };

  // Sail toward the best goal.
  let best: { ship: Ship; route: Sq[]; score: number } | null = null;
  for (const x of ships) {
    if (T.frozen.includes(x.id) || T.mastLeft[x.id] === undefined) continue;
    const budget = T.mastLeft[x.id] + T.pool;
    if (budget <= 0) continue;
    const { dist, steps, route } = paths(v, x);
    for (const g of goals(v, x)) {
      if (g.sq === x.sq) continue;
      const d = dist.get(g.sq);
      if (d === undefined) continue;
      const score = g.value / (1 + d / 3) + (steps.get(g.sq)! <= budget ? 2 : 0);
      if (!best || score > best.score) best = { ship: x, route: route(g.sq).slice(0, budget), score };
    }
  }
  if (best && best.route.length) {
    return { type: "sail", ship: best.ship.id, path: best.route, toll: tollFor(v, best.ship, best.route) };
  }
  return { type: "endTurn" };
}

function pickIsland(v: GameView): Action {
  const board = boardFor(v.mapId);
  const free = Object.values(board.islands).filter((i) => i.kind === "resource" && i.skulls === 1 && v.owners[i.key] === null);
  const taken = Object.keys(v.owners).filter((k) => v.owners[k] !== null).flatMap((k) => board.islands[k].ports);
  const far = (q: Sq) => Math.min(99, ...taken.map((t) => Math.abs(rowOf(t) - rowOf(q)) + Math.abs(colOf(t) - colOf(q))));
  free.sort((a, b) => far(b.ports[0]) - far(a.ports[0]));
  return { type: "pickIsland", island: free[0].key };
}

export function answerPending(v: GameView): Action | null {
  const p = v.pending!;
  const me = v.you;
  const hand = v.players[me].hand!;
  switch (p.kind) {
    case "tableTrade": {
      const w = weights(v);
      if (me === p.from) {
        let best: { seat: number; value: number } | null = null;
        for (const [k, ans] of Object.entries(p.answers)) {
          if (ans.answer !== "accept" && ans.answer !== "counter") continue;
          const give = ans.answer === "counter" ? ans.give : p.give;
          const get = ans.answer === "counter" ? ans.get : p.get;
          if (!hasCards(hand, give)) continue;
          const value = handValue(get, w) - handValue(give, w);
          if (value >= 0 && (!best || value > best.value)) best = { seat: Number(k), value };
        }
        return best ? { type: "pickTrade", with: best.seat } : { type: "cancel" };
      }
      const ok = hasCards(hand, p.get) && handValue(p.give, w) - handValue(p.get, w) >= 0;
      return { type: "respond", answer: ok ? "accept" : "reject" };
    }
    case "trade": {
      const w = weights(v);
      const give = me === p.to ? p.get : p.give;
      const get = me === p.to ? p.give : p.get;
      const ok = hasCards(hand, give) && handValue(get, w) - handValue(give, w) >= 0;
      return { type: "respond", answer: ok ? "accept" : "reject" };
    }
    case "threat": {
      const ship = v.ships.find((x) => x.id === p.ship);
      const odds = ship ? fightOdds(v, ship, p.target) : 0;
      const total = handTotal(p.demand);
      const mine = p.target.kind === "ship" ? v.ships.find((x) => x.id === (p.target as { id: number }).id) : null;
      const scared = odds >= 0.5 && (mine ? mine.lives === 1 || total <= 2 : total <= 3);
      return { type: "respond", answer: scared && hasCards(hand, p.demand) ? "accept" : "reject" };
    }
    case "bribeWindow": {
      const ship = v.ships.find((x) => x.id === p.ship);
      const odds = ship ? fightOdds(v, ship, p.target) : 0;
      const mine = p.target.kind === "ship" ? v.ships.find((x) => x.id === (p.target as { id: number }).id) : null;
      const stakes = mine ? mine.lives === 1 : true;
      if (odds >= 0.5 && stakes && p.offers < 2 && handTotal(hand) > 0) {
        const cards = cheapest(v, Math.min(handTotal(hand), p.offers + 1));
        const h = emptyHand();
        for (const r of cards) h[r]++;
        return { type: "bribe", cards: h };
      }
      return { type: "respond", answer: "reject" };
    }
    case "bribeOffer": {
      const ship = v.ships.find((x) => x.id === p.ship);
      const odds = ship ? fightOdds(v, ship, p.target) : 0;
      const total = handTotal(p.cards);
      return { type: "respond", answer: total >= 2 || odds < 0.6 ? "accept" : "reject" };
    }
    case "treasure":
      return { type: "treasure", choice: treasureChoice(v, p.card, p.ship) };
    case "freeResource":
      return { type: "freeResource", res: mostNeeded(v) };
    case "placeShip":
      return { type: "placeShip", at: p.options[0] };
  }
}

function treasureChoice(v: GameView, card: string, shipId: number): TreasureChoice {
  const me = v.you;
  const def = TREASURE_BY_ID[card];
  const board = boardFor(v.mapId);
  const foes = v.players.map((_, i) => i).filter((i) => i !== me && !v.turn.treaties.includes(i));
  const enemyShips = v.ships.filter((x) => foes.includes(x.owner)).sort((a, b) => a.lives - b.lives || v.players[b.owner].score - v.players[a.owner].score);
  const richest = [...foes].sort((a, b) => v.players[b].cards - v.players[a].cards);
  const freeSea = (q: Sq) => isSea(board, q) && !shipAt(v, q);
  switch (def.choice) {
    case "res2": { const r = mostNeeded(v); return { res: [r, r] }; }
    case "res1": return { res: ["gold"] };
    case "discard2": return { res: cheapest(v, 2) };
    case "player": return { player: richest.find((p) => v.players[p].cards > 0) ?? richest[0] };
    case "enemyShip": return { ship: enemyShips[0]?.id };
    case "siren": {
      const target = [...enemyShips].sort((a, b) => v.players[b.owner].score - v.players[a.owner].score)[0];
      const spot = board.kind.map((_, q) => q).find((q) => inStorm(v.storm, q) && freeSea(q));
      return { ship: target?.id, sq: spot };
    }
    case "sea": {
      const ship = v.ships.find((x) => x.id === shipId)!;
      const gs = goals(v, ship).filter((g) => freeSea(g.sq)).sort((a, b) => b.value - a.value);
      return { sq: gs[0]?.sq ?? ship.sq };
    }
    case "stormCenter": {
      const leader = [...foes].sort((a, b) => v.players[b].score - v.players[a].score)[0];
      const port = islandsOf(v, leader).flatMap((k) => board.islands[k].ports)[0];
      const away = board.kind.map((_, q) => q).find((q) => shipsOf(v, me).every((x) => Math.abs(rowOf(x.sq) - rowOf(q)) + Math.abs(colOf(x.sq) - colOf(q)) > 5));
      return { sq: port ?? away ?? 0 };
    }
    case "tax": {
      const ship = v.ships.find((x) => x.id === shipId);
      return { option: v.players[me].hand!.gold <= 3 || (ship?.lives ?? 1) === 1 ? "gold" : "life" };
    }
    case "deed": {
      const mine = islandsOf(v, me).sort((a, b) => board.islands[a].skulls - board.islands[b].skulls)[0];
      const theirs = Object.keys(v.owners)
        .filter((k) => { const o = v.owners[k]; return o !== null && foes.includes(o); })
        .sort((a, b) => board.islands[b].skulls - board.islands[a].skulls)[0];
      if (mine && theirs && board.islands[theirs].skulls > board.islands[mine].skulls) return { island: mine, island2: theirs };
      return { skip: true };
    }
    default: return {};
  }
}
