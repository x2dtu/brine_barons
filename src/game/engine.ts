import {
  type Board, type Sq, compileMap, neighbors, isSea, canPass, openEdge, rowOf, colOf, label, ROWS, COLS,
} from "./board";
import { MAPS, DEFAULT_MAP } from "./maps";
import { BASE_RULES, type RuleSet, PLAYER_COLORS, MAX_COUNTERS, MAX_BRIBES } from "./rules";
import { TREASURE_BY_ID, buildDeck, type Ctx } from "./treasure";
import { randInt, rollD6, shuffle } from "./rng";
import {
  type Action, type GameSettings, type GameState, type GameView, type Hand, type Item, type LogEntry,
  type Pending, type Res, type Ship, type Snap, type CardMove, type CardEnd, type Target, type TreasureChoice, RESOURCES, emptyHand,
} from "./types";

export const MIN_PLAYERS = 2;
export const MAX_PLAYERS = 6;
/** Safety valve for simulations: after this many turns the highest score wins. */
export const MAX_TURNS = 1500;

const boards = new Map<string, Board>();
export function boardFor(mapId: string): Board {
  let b = boards.get(mapId);
  if (!b) {
    b = compileMap(MAPS[mapId] ?? MAPS[DEFAULT_MAP]);
    boards.set(mapId, b);
  }
  return b;
}
export const rulesFor = (_s: { settings: GameSettings }): RuleSet => BASE_RULES;

export function clampSettings(x: Partial<GameSettings>): GameSettings {
  const wt = Number(x.winTarget);
  return {
    mapId: typeof x.mapId === "string" && MAPS[x.mapId] ? x.mapId : DEFAULT_MAP,
    winTarget: Number.isInteger(wt) && wt >= 5 && wt <= 20 ? wt : 10,
    slowAi: x.slowAi !== false,
  };
}

// ---------- small helpers (also used by the AI and the UI) ----------

export const handTotal = (h: Hand) => h.wood + h.iron + h.rum + h.gold;
export const hasCards = (h: Hand, need: Partial<Hand>) => RESOURCES.every((r) => h[r] >= (need[r] ?? 0));
export function validHand(x: unknown, max = 20): x is Hand {
  if (!x || typeof x !== "object") return false;
  const h = x as Record<string, unknown>;
  let t = 0;
  for (const r of RESOURCES) {
    const v = h[r];
    if (!Number.isInteger(v) || (v as number) < 0 || (v as number) > max) return false;
    t += v as number;
  }
  return t <= max;
}
export const fmtHand = (h: Partial<Hand>) =>
  RESOURCES.filter((r) => (h[r] ?? 0) > 0).map((r) => `${h[r]} ${r}`).join(", ") || "nothing";

export function inStorm(storm: Sq, s: Sq): boolean {
  return Math.abs(rowOf(s) - rowOf(storm)) <= 1 && Math.abs(colOf(s) - colOf(storm)) <= 1;
}
export const shipAt = (s: { ships: Ship[] }, q: Sq) => s.ships.find((x) => x.sq === q) ?? null;
export const shipsOf = (s: { ships: Ship[] }, p: number) => s.ships.filter((x) => x.owner === p);
export const islandsOf = (s: { owners: Record<string, number | null> }, p: number) =>
  Object.keys(s.owners).filter((k) => s.owners[k] === p);

export function scoreOf(s: { ships: Ship[]; owners: Record<string, number | null>; players: { infamyCards: number }[] }, p: number) {
  return shipsOf(s, p).length + islandsOf(s, p).length + s.players[p].infamyCards;
}

type Pub = Pick<GameState, "ships" | "owners" | "storm" | "mapId" | "turn">;

/** Two squares are "next to each other" for battles and trades: orthogonal, no barrier, same side of the storm border. */
export function adjacentOpen(s: Pub, a: Sq, b: Sq): boolean {
  return neighbors(a).includes(b) && openEdge(boardFor(s.mapId), a, b) && inStorm(s.storm, a) === inStorm(s.storm, b);
}

/** A port whose trading is not blocked by the storm. */
const openPort = (s: Pub, q: Sq) => !inStorm(s.storm, q);

export function portIsland(s: Pub, q: Sq): string | null {
  const b = boardFor(s.mapId);
  return b.kind[q] === "port" ? b.islandAt[q] : null;
}

/** Can players a and b trade right now? (Either may be the active player.) */
export function canTrade(s: Pub, a: number, b: number): boolean {
  if (a === b) return false;
  const board = boardFor(s.mapId);
  const docked = (x: Ship) => {
    const k = portIsland(s, x.sq);
    return k && openPort(s, x.sq) ? k : null;
  };
  const sa = shipsOf(s, a), sb = shipsOf(s, b);
  for (const x of sa) {
    const k = docked(x);
    if (k && (board.islands[k].kind === "merchant" || s.owners[k] === b)) return true;
  }
  for (const y of sb) {
    const k = docked(y);
    if (k && (board.islands[k].kind === "merchant" || s.owners[k] === a)) return true;
  }
  return sa.some((x) => sb.some((y) => adjacentOpen(s, x.sq, y.sq)));
}

export function producing(s: Pub, key: string): boolean {
  return boardFor(s.mapId).islands[key].ports.some((q) => !inStorm(s.storm, q));
}

/** Probability that attacker (d6 + a) beats defender (d6 + d), ties to the attacker. */
export function winChance(a: number, d: number): number {
  let w = 0;
  for (let x = 1; x <= 6; x++) for (let y = 1; y <= 6; y++) if (x + a >= y + d) w++;
  return w / 36;
}

export function targetOwner(s: Pub, t: Target): number | null {
  if (t.kind === "ship") return s.ships.find((x) => x.id === t.id)?.owner ?? null;
  return s.owners[t.key] ?? null;
}

/** Why `ship` can't attack (or threaten) `target` right now, or null if it can. */
export function attackProblem(s: Pub, me: number, shipId: number, t: Target, threat = false): string | null {
  const ship = s.ships.find((x) => x.id === shipId && x.owner === me);
  if (!ship) return "That's not your ship.";
  const board = boardFor(s.mapId);
  if (t.kind === "ship") {
    const other = s.ships.find((x) => x.id === t.id);
    if (!other || other.owner === me) return "Pick an enemy ship.";
    if (!adjacentOpen(s, ship.sq, other.sq)) return "Your ship must be next to theirs (not across land or the storm border).";
  } else {
    const isl = board.islands[t.key];
    if (!isl || isl.kind !== "resource") return "Pick a resource island.";
    if (!isl.ports.includes(ship.sq)) return "Your ship must be in that island's port.";
    if (s.owners[t.key] === me) return "You already own it.";
    if (threat && s.owners[t.key] == null) return "Nobody owns that island.";
  }
  const owner = targetOwner(s, t);
  if (owner !== null && s.turn.treaties.includes(owner)) return "You have a treaty with them this turn.";
  if (s.turn.done.includes(doneKey(threat, shipId, t))) return threat ? "You already threatened that with this ship." : "This ship already attacked that this turn.";
  // A threat is a promise not to attack, so it makes no sense after this ship has attacked.
  if (threat && s.turn.done.includes(doneKey(false, shipId, t))) return "This ship already attacked that this turn.";
  return null;
}
const doneKey = (threat: boolean, shipId: number, t: Target) =>
  `${threat ? "t" : "a"}:${shipId}>${t.kind === "ship" ? `s${t.id}` : `i${t.key}`}`;

/** Squares where a new ship may be placed while you have other ships. */
export function buildSpots(s: Pub, p: number): Sq[] {
  const board = boardFor(s.mapId);
  const out = new Set<Sq>();
  for (const k of islandsOf(s, p)) for (const q of board.islands[k].ports) if (!shipAt(s, q)) out.add(q);
  for (const x of shipsOf(s, p))
    for (const n of neighbors(x.sq)) if (isSea(board, n) && !shipAt(s, n) && adjacentOpen(s, x.sq, n)) out.add(n);
  return [...out];
}

/** Can `ship` dig up dig site `site`? */
export function canDig(s: Pub & { digs: Sq[] }, ship: Ship, site: number): boolean {
  const q = s.digs[site];
  if (q === undefined) return false;
  if (inStorm(s.storm, q) !== inStorm(s.storm, ship.sq)) return false;
  if (ship.sq === q) return true;
  const board = boardFor(s.mapId);
  return !isSea(board, q) && neighbors(ship.sq).includes(q) && openEdge(board, ship.sq, q);
}

/** Who has to act: the player a pending choice waits on, or the active player. */
export function actingPlayers(s: GameState): number[] {
  if (s.phase === "over") return [];
  if (s.phase === "pick") return [s.pick.order[s.pick.idx]];
  if (s.pending) return pendingActors(s.pending);
  return [s.turn.player];
}

/** Players a pending choice waits on. A table trade waits on everyone still deciding, then on the proposer. */
export function pendingActors(p: Pending): number[] {
  if (p.kind === "tableTrade") {
    const waiting = Object.keys(p.answers).map(Number).filter((k) => p.answers[k].answer === "waiting");
    return waiting.length ? waiting : [p.from];
  }
  return [pendingResponder(p)];
}

export function pendingResponder(p: Pending): number {
  switch (p.kind) {
    case "tableTrade": return pendingActors(p)[0];
    case "trade": return p.waiting;
    case "threat": return p.to;
    case "bribeWindow": return p.defender;
    case "bribeOffer": return p.attacker;
    default: return p.player;
  }
}

// ---------- setup ----------

export function createGame(
  seats: { name: string; kind: "human" | "ai" }[],
  settings: GameSettings,
  seed: number,
  opts: { script?: number[] } = {},
): GameState {
  const n = seats.length;
  const s: GameState = {
    id: seed >>> 0,
    mapId: settings.mapId,
    settings,
    phase: "pick",
    players: seats.map((x, i) => ({ name: x.name, kind: x.kind, color: PLAYER_COLORS[i], hand: emptyHand(), infamyCards: 0 })),
    ships: [],
    nextShipId: 1,
    owners: {},
    digs: [],
    storm: 0,
    deck: [],
    pick: { order: [], idx: 0, rolls: [] },
    turn: freshTurn(0),
    pending: null,
    log: [],
    winner: null,
    rng: seed >>> 0,
    script: opts.script ? [...opts.script] : [],
    turnCount: 0,
  };
  const board = boardFor(s.mapId);
  for (const isl of Object.values(board.islands)) if (isl.kind === "resource") s.owners[isl.key] = null;
  s.deck = shuffle(s, buildDeck());
  const startPorts = Object.values(board.islands).filter((i) => i.kind === "resource" && i.skulls === 1).flatMap((i) => i.ports);
  for (let tries = 0; ; tries++) {
    s.storm = compass(s);
    if (tries > 200 || !startPorts.some((q) => inStorm(s.storm, q))) break;
  }
  for (let i = 0; i < rulesFor(s).digSites(n); i++) s.digs.push(compass(s));
  log(s, `The storm gathers around ${label(s.storm)}. Dig sites: ${s.digs.map(label).join(", ")}.`, { kind: "storm" });
  // Roll-off for picking order: highest picks first, then counter-clockwise.
  const rolls = seats.map(() => rollD6(s));
  let top = seats.map((_, i) => i).filter((i) => rolls[i] === Math.max(...rolls));
  while (top.length > 1) {
    const re = top.map(() => rollD6(s));
    const best = Math.max(...re);
    top = top.filter((_, k) => re[k] === best);
  }
  const first = top[0];
  s.pick = { order: Array.from({ length: n }, (_, k) => (first - k + n) % n), idx: 0, rolls };
  log(s, `Roll-off: ${seats.map((x, i) => `${x.name} ${rolls[i]}`).join(", ")}. ${seats[first].name} picks a starting island first.`, { dice: rolls });
  return s;
}

function freshTurn(player: number): GameState["turn"] {
  return { player, rolled: null, pool: 0, mastLeft: {}, frozen: [], done: [], treaties: [], shipless: null, endNow: false };
}

const compass = (s: GameState): Sq => randInt(s, ROWS * COLS);
const d6 = (s: GameState) => rollD6(s);

/** Snapshots are kept on this many recent entries (server memory) and sent for fewer (bandwidth). */
const SNAP_KEEP = 120;
export const SNAP_SEND = 80;

function snapOf(s: GameState): Snap {
  return {
    ships: s.ships.map((x) => ({ ...x })),
    owners: { ...s.owners },
    storm: s.storm,
    digs: [...s.digs],
    players: s.players.map((p, i) => ({ cards: handTotal(p.hand), infamyCards: p.infamyCards, score: scoreOf(s, i) })),
    turn: s.turn.player,
  };
}

function log(s: GameState, text: string, extra: Partial<Omit<LogEntry, "n" | "text">> = {}) {
  s.log.push({ n: s.log.length, text, ...extra, snap: snapOf(s) });
  const old = s.log[s.log.length - 1 - SNAP_KEEP];
  if (old) delete old.snap;
}
const nm = (s: GameState, p: number) => s.players[p].name;

function randomRes(s: GameState): Res {
  return RESOURCES[randInt(s, 4)];
}

/** Draw from the (infinite) facedown deck. */
function draw(s: GameState, p: number, n: number, why: string) {
  if (n <= 0) return;
  const got: Res[] = [];
  for (let i = 0; i < n; i++) {
    const r = randomRes(s);
    s.players[p].hand[r]++;
    got.push(r);
  }
  log(s, `${nm(s, p)} draws ${n} resource card${n === 1 ? "" : "s"}${why}.`, { who: p, fx: { draw: { player: p, n } } });
  log(s, `You drew: ${got.join(", ")}.`, { only: [p], who: p, fx: { drawn: got } });
}

/** Nearest empty sea square to q (q itself if it is one). */
function nearestFreeSea(s: GameState, q: Sq, ignore?: Ship): Sq {
  const board = boardFor(s.mapId);
  const free = (x: Sq) => isSea(board, x) && s.ships.every((y) => y === ignore || y.sq !== x);
  if (free(q)) return q;
  const seen = new Set([q]);
  let ring = [q];
  while (ring.length) {
    const next: Sq[] = [];
    for (const x of ring) for (const y of neighbors(x)) if (!seen.has(y)) { seen.add(y); next.push(y); }
    const hits = next.filter(free);
    if (hits.length) return hits[randInt(s, hits.length)];
    ring = next;
  }
  return q;
}

function addShip(s: GameState, p: number, at: Sq): Ship {
  const ship: Ship = { id: s.nextShipId++, owner: p, sq: at, lives: rulesFor(s).maxLives, cannons: 0, masts: 0 };
  s.ships.push(ship);
  checkWin(s);
  return ship;
}

function damage(s: GameState, ship: Ship, n: number, infamyTo: number | null) {
  if (!s.ships.includes(ship)) return;
  ship.lives -= n;
  if (ship.lives > 0) {
    log(s, `${nm(s, ship.owner)}'s ship is hit (${ship.lives} ${ship.lives === 1 ? "life" : "lives"} left).`, { who: ship.owner, kind: "battle", fx: { hit: ship.id } });
    return;
  }
  s.ships = s.ships.filter((x) => x !== ship);
  log(s, `${nm(s, ship.owner)}'s ship sinks at ${label(ship.sq)}!`, { who: ship.owner, kind: "battle", fx: { sunk: { sq: ship.sq, owner: ship.owner } } });
  if (infamyTo !== null) {
    s.players[infamyTo].infamyCards++;
    log(s, `${nm(s, infamyTo)} gains an Infamy card for the sinking.`, { who: infamyTo, fx: { infamy: { player: infamyTo, from: "other" } } });
  }
  if (ship.owner === s.turn.player && s.phase === "play" && shipsOf(s, ship.owner).length === 0) s.turn.endNow = true;
  checkWin(s);
}

function setOwner(s: GameState, key: string, p: number | null) {
  s.owners[key] = p;
  checkWin(s);
}

function checkWin(s: GameState) {
  if (s.phase !== "play") return;
  const n = s.players.length;
  for (let k = 0; k < n; k++) {
    const p = (s.turn.player + k) % n;
    if (scoreOf(s, p) >= s.settings.winTarget) {
      s.phase = "over";
      s.winner = p;
      s.pending = null;
      log(s, `${nm(s, p)} reaches ${scoreOf(s, p)} Infamy and rules the seas!`, { who: p, kind: "win" });
      return;
    }
  }
}

function moveStorm(s: GameState, center: Sq) {
  const from = s.storm;
  s.storm = center;
  log(s, `The storm moves to ${label(center)}.`, { kind: "storm", fx: { storm: { from, to: center } } });
}

function startTurn(s: GameState, p: number) {
  s.turn = freshTurn(p);
  s.turnCount++;
  log(s, `${nm(s, p)}'s turn.`, { who: p, kind: "turn" });
  const isl = islandsOf(s, p);
  const base = isl.filter((k) => producing(s, k)).length;
  const hook = rulesFor(s).hooks.income;
  draw(s, p, hook ? hook(s, p, base) : base, base === isl.length ? " from their islands" : " (the storm blocks some islands)");
  if (shipsOf(s, p).length === 0) {
    s.turn.shipless = { rolled: false, acquired: false };
    log(s, `${nm(s, p)} has no ship and must find one.`, { who: p });
    if (isl.length === 0 && s.players[p].infamyCards === 0) s.pending = { kind: "freeResource", player: p };
  }
}

function endTurnNow(s: GameState) {
  if (s.phase !== "play") return;
  if (s.turnCount >= MAX_TURNS) {
    let best = 0;
    for (let p = 1; p < s.players.length; p++) if (scoreOf(s, p) > scoreOf(s, best)) best = p;
    s.phase = "over";
    s.winner = best;
    log(s, `Time's up! ${nm(s, best)} has the most Infamy.`, { who: best, kind: "win" });
    return;
  }
  startTurn(s, (s.turn.player + 1) % s.players.length);
}

function giveShip(s: GameState, p: number) {
  const board = boardFor(s.mapId);
  s.turn.shipless!.acquired = true;
  const options = islandsOf(s, p).flatMap((k) => board.islands[k].ports).filter((q) => !shipAt(s, q));
  if (options.length > 1) {
    s.pending = { kind: "placeShip", player: p, options };
    return;
  }
  const at = options.length ? options[0] : nearestFreeSea(s, compass(s));
  const ship = addShip(s, p, at);
  log(s, `${nm(s, p)}'s new ship appears at ${label(ship.sq)}.`, { who: p });
}

// ---------- treasure ----------

function makeCtx(s: GameState, shipId: number): Ctx {
  const board = boardFor(s.mapId);
  const me = s.turn.player;
  // Card movements wait here and are attached to the next log line, so the client can animate them.
  let moves: CardMove[] = [];
  const record = (m: CardMove) => {
    const last = moves[moves.length - 1];
    if (last && JSON.stringify(last.from) === JSON.stringify(m.from) && JSON.stringify(last.to) === JSON.stringify(m.to) && !last.secret && !m.secret) {
      last.n += m.n;
      last.cards = [...(last.cards ?? []), ...(m.cards ?? [])];
    } else moves.push(m);
  };
  return {
    s, board, me,
    ship: s.ships.find((x) => x.id === shipId) ?? null,
    others: () => s.players.map((_, i) => i).filter((i) => i !== me),
    targetable: (p) => p !== me && !s.turn.treaties.includes(p),
    gain: (p, r, n) => { s.players[p].hand[r] += n; if (n > 0) record(moveOf(BANK, seatEnd(p), { [r]: n })); },
    lose: (p, r, n) => {
      const k = Math.min(n, s.players[p].hand[r]);
      s.players[p].hand[r] -= k;
      if (k > 0) record(moveOf(seatEnd(p), BANK, { [r]: k }));
      return k;
    },
    move: (from, to, r, n) => {
      const k = Math.min(n, s.players[from].hand[r]);
      s.players[from].hand[r] -= k;
      s.players[to].hand[r] += k;
      if (k > 0) record(moveOf(seatEnd(from), seatEnd(to), { [r]: k }));
      return k;
    },
    cards: (p) => handTotal(s.players[p].hand),
    stealRandom: (p, to) => {
      const h = s.players[p].hand;
      const total = handTotal(h);
      if (!total) return null;
      let k = randInt(s, total);
      for (const r of RESOURCES) {
        if (k < h[r]) {
          h[r]--;
          s.players[to].hand[r]++;
          record({ from: seatEnd(p), to: seatEnd(to), n: 1, cards: [r], secret: [p, to] });
          return r;
        }
        k -= h[r];
      }
      return null;
    },
    damage: (ship, n) => damage(s, ship, n, null),
    heal: (ship, n) => { const k = Math.max(0, Math.min(n, rulesFor(s).maxLives - ship.lives)); ship.lives += k; return k; },
    upgrade: (ship, item) => {
      const r = rulesFor(s);
      if (item === "cannon" ? ship.cannons >= r.maxCannons : ship.masts >= r.maxMasts) return false;
      if (item === "cannon") ship.cannons++; else ship.masts++;
      return true;
    },
    infamy: (p, n) => { s.players[p].infamyCards += n; checkWin(s); },
    relocate: (ship, to) => { ship.sq = nearestFreeSea(s, to, ship); },
    compass: () => compass(s),
    moveStorm: (c) => moveStorm(s, c),
    inStorm: (q) => inStorm(s.storm, q),
    freeSea: (q) => Number.isInteger(q) && q >= 0 && q < board.kind.length && isSea(board, q) && !shipAt(s, q),
    enemyShips: () => s.ships.filter((x) => x.owner !== me),
    setOwner: (k, p) => setOwner(s, k, p),
    d6: () => d6(s),
    endTurn: () => { s.turn.endNow = true; },
    log: (text, extra) => {
      const fx = { ...(extra?.fx ?? {}), ...(moves.length && !extra?.only ? { moves } : {}) };
      if (!extra?.only) moves = [];
      log(s, text, { kind: "treasure", who: me, ...extra, fx: Object.keys(fx).length ? fx : undefined });
    },
    name: (p) => nm(s, p),
  };
}

function dig(s: GameState, site: number, shipId: number, depth = 0) {
  const id = s.deck.shift();
  if (!id) return;
  const def = TREASURE_BY_ID[id];
  const me = s.turn.player;
  log(s, `${nm(s, me)} digs up treasure: ${def.name}. ${def.text}`, { who: me, kind: "treasure", fx: { card: id, dig: s.digs[site] } });
  const ctx = makeCtx(s, shipId);
  if (def.choice && (def.canChoose ? def.canChoose(ctx) : true)) {
    s.pending = { kind: "treasure", player: me, ship: shipId, card: id, site, depth };
    return;
  }
  def.resolve(ctx, null);
  finishDig(s, site, id, depth);
}

function finishDig(s: GameState, site: number, card: string, depth: number) {
  s.deck.push(card);
  s.digs[site] = compass(s);
  log(s, `The dig site moves to ${label(s.digs[site])}.`, { kind: "treasure" });
  if (s.phase !== "play" || s.turn.endNow || depth > 6) return;
  const under = shipAt(s, s.digs[site]);
  if (under && under.owner === s.turn.player) {
    log(s, `It lands right under ${nm(s, under.owner)}'s ship!`, { who: under.owner, kind: "treasure" });
    dig(s, site, under.id, depth + 1);
  }
}

// ---------- battles ----------

function resolveBattle(s: GameState, shipId: number, t: Target) {
  const ship = s.ships.find((x) => x.id === shipId);
  if (!ship) return;
  const me = ship.owner;
  const hooks = rulesFor(s).hooks;
  const a = d6(s), d = d6(s);
  const aBonus = ship.cannons + (hooks.attackBonus?.(s, ship, t) ?? 0);
  const dBonusHook = hooks.defenseBonus?.(s, ship, t) ?? 0;
  const board = boardFor(s.mapId);
  if (t.kind === "ship") {
    const other = s.ships.find((x) => x.id === t.id);
    if (!other) return;
    const as = a + aBonus, ds = d + other.cannons + dBonusHook;
    const win = as >= ds;
    log(s, `${nm(s, me)} attacks ${nm(s, other.owner)}'s ship: ${a}+${aBonus} = ${as} vs ${d}+${ds - d} = ${ds}. ${win ? nm(s, me) : nm(s, other.owner)} wins.`, {
      dice: [a, d], who: me, kind: "battle",
      fx: { battle: { att: me, def: other.owner, target: `${nm(s, other.owner)}'s ship`, a, ab: aBonus, d, db: ds - d, win } },
    });
    if (win) damage(s, other, 1, me);
    else damage(s, ship, 1, other.owner);
  } else {
    const isl = board.islands[t.key];
    const owner = s.owners[t.key];
    const as = a + aBonus, ds = d + isl.skulls + dBonusHook;
    const win = as >= ds;
    log(s, `${nm(s, me)} attacks ${isl.name}${owner !== null ? ` (${nm(s, owner)})` : ""}: ${a}+${aBonus} = ${as} vs ${d}+${ds - d} = ${ds}.`, {
      dice: [a, d], who: me, kind: "battle",
      fx: { battle: { att: me, def: owner, target: isl.name, a, ab: aBonus, d, db: ds - d, win } },
    });
    if (win) {
      s.owners[t.key] = me;
      log(s, `${nm(s, me)} conquers ${isl.name}!`, { who: me, kind: "battle", fx: { flag: t.key } });
      checkWin(s);
    } else {
      log(s, `${isl.name} holds.`, { kind: "battle" });
      damage(s, ship, 1, owner);
    }
  }
}

// ---------- actions ----------

const isRes = (r: unknown): r is Res => RESOURCES.includes(r as Res);

const seatEnd = (p: number): CardEnd => ({ seat: p });
const BANK: CardEnd = { bank: true };
const listCards = (h: Partial<Hand>): Res[] => RESOURCES.flatMap((r) => Array.from({ length: h[r] ?? 0 }, () => r));
function moveOf(from: CardEnd, to: CardEnd, h: Partial<Hand>): CardMove {
  const cards = listCards(h);
  return { from, to, n: cards.length, cards };
}

function pay(h: Hand, cost: Partial<Hand>) {
  for (const r of RESOURCES) h[r] -= cost[r] ?? 0;
}
function transfer(s: GameState, from: number, to: number, cards: Hand) {
  pay(s.players[from].hand, cards);
  for (const r of RESOURCES) s.players[to].hand[r] += cards[r];
}
function treaty(s: GameState, a: number, b: number) {
  const other = a === s.turn.player ? b : a;
  if (!s.turn.treaties.includes(other)) s.turn.treaties.push(other);
  log(s, `${nm(s, a)} and ${nm(s, b)} are under treaty for the rest of the turn.`, { kind: "trade" });
}

/** Validate and apply an action. Returns an error message, or null on success. */
export function applyAction(s: GameState, actor: number, a: Action): string | null {
  const err = apply(s, actor, a);
  if (err) return err;
  if (s.phase === "play" && !s.pending && s.turn.endNow) endTurnNow(s);
  checkWin(s);
  return null;
}

function apply(s: GameState, me: number, a: Action): string | null {
  if (s.phase === "over") return "The game is over.";
  const board = boardFor(s.mapId);
  const R = rulesFor(s);
  const P = s.players[me];
  if (!P) return "Not a player.";

  if (s.phase === "pick") {
    if (a.type !== "pickIsland") return "Pick a starting island.";
    if (s.pick.order[s.pick.idx] !== me) return "It's not your pick.";
    const isl = board.islands[a.island];
    if (!isl || isl.kind !== "resource" || isl.skulls !== 1) return "Pick a one-skull island.";
    if (s.owners[a.island] !== null) return "That island is taken.";
    s.owners[a.island] = me;
    const port = isl.ports.find((q) => !shipAt(s, q)) ?? nearestFreeSea(s, isl.ports[0]);
    s.ships.push({ id: s.nextShipId++, owner: me, sq: port, lives: R.maxLives, cannons: 0, masts: 0 });
    log(s, `${P.name} raises a flag on ${isl.name}.`, { who: me });
    s.pick.idx++;
    if (s.pick.idx >= s.pick.order.length) {
      for (let p = 0; p < s.players.length; p++) draw(s, p, R.startCards, " to start");
      s.phase = "play";
      startTurn(s, s.pick.order[s.pick.order.length - 1]);
    }
    return null;
  }

  const pend = s.pending;
  if (pend) return applyPending(s, me, a, pend);
  if (me !== s.turn.player) return "It's not your turn.";
  const T = s.turn;
  const myShip = (id: unknown) => s.ships.find((x) => x.id === id && x.owner === me) ?? null;

  switch (a.type) {
    case "roll": {
      if (T.rolled !== null) return "You already rolled.";
      if (!shipsOf(s, me).length) return T.shipless && !T.shipless.rolled ? "Roll for a ship first." : "You have no ships to sail.";
      const d = d6(s);
      T.rolled = d;
      log(s, `${P.name} rolls the sailing die: ${d}.`, { dice: [d], who: me, fx: { roll: [d] } });
      if (d === 1) moveStorm(s, compass(s));
      T.pool = d + (R.hooks.sailBonus?.(s, me, d) ?? 0);
      for (const x of shipsOf(s, me)) T.mastLeft[x.id] = x.masts;
      return null;
    }
    case "sail": {
      if (T.rolled === null) return "Roll the sailing die first.";
      const ship = myShip(a.ship);
      if (!ship) return "That's not your ship.";
      if (T.frozen.includes(ship.id) || T.mastLeft[ship.id] === undefined) return "This ship was built after the roll and can't sail this turn.";
      if (!Array.isArray(a.path) || !a.path.length || a.path.length > 40) return "Bad path.";
      const toll = Array.isArray(a.toll) ? a.toll : [];
      if (toll.length > 40 || !toll.every(isRes)) return "Bad toll.";
      const hand = { ...P.hand };
      let pos = ship.sq, mast = T.mastLeft[ship.id], pool = T.pool, used = 0;
      for (const next of a.path) {
        if (!Number.isInteger(next) || !neighbors(pos).includes(next)) return "Ships move one square at a time, not diagonally.";
        if (!canPass(board, pos, next)) return "Land blocks that way.";
        if (shipAt(s, next)) return "Another ship is in the way.";
        if (mast > 0) mast--;
        else if (pool > 0) pool--;
        else return "Not enough moves left.";
        if (inStorm(s.storm, pos) !== inStorm(s.storm, next)) {
          for (let k = 0; k < 2; k++) {
            const r = toll[used++];
            if (!r) return "Crossing the storm border costs 2 resource cards.";
            if (hand[r] <= 0) return "You don't have those cards for the storm toll.";
            hand[r]--;
          }
        }
        pos = next;
      }
      if (used !== toll.length) return "Too many toll cards.";
      const from = ship.sq;
      ship.sq = pos;
      T.mastLeft[ship.id] = mast;
      T.pool = pool;
      P.hand = hand;
      log(s, `${P.name} sails ${label(from)} → ${label(pos)}.`, { who: me, fx: { ship: ship.id, path: [from, ...a.path] } });
      if (used) log(s, `${P.name} pays ${used} cards to brave the storm (${fmtHand(countRes(toll))}).`, { who: me, kind: "storm", fx: { moves: [moveOf(seatEnd(me), BANK, countRes(toll))] } });
      return null;
    }
    case "build": {
      if (!["ship", "cannon", "mast", "life"].includes(a.item)) return "Build what?";
      const cost = R.costs[a.item as Item];
      if (!hasCards(P.hand, cost)) return "You can't afford that.";
      if (a.item === "ship") {
        if (T.shipless && !T.shipless.acquired) return "Use 'get a ship' while you have no ship.";
        if (shipsOf(s, me).length >= R.maxShips) return `Fleets are limited to ${R.maxShips} ships.`;
        if (a.at === undefined || !buildSpots(s, me).includes(a.at)) return "Place it in one of your free ports or next to one of your ships.";
        pay(P.hand, cost);
        const ship = addShip(s, me, a.at);
        if (T.rolled !== null) T.frozen.push(ship.id);
        log(s, `${P.name} builds a ship at ${label(a.at)}.`, { who: me });
        return null;
      }
      const ship = myShip(a.ship);
      if (!ship) return "Pick one of your ships.";
      if (a.item === "cannon" && ship.cannons >= R.maxCannons) return `A ship holds at most ${R.maxCannons} cannons.`;
      if (a.item === "mast" && ship.masts >= R.maxMasts) return `A ship holds at most ${R.maxMasts} masts.`;
      if (a.item === "life" && ship.lives >= R.maxLives) return "That ship is at full lives.";
      pay(P.hand, cost);
      if (a.item === "cannon") ship.cannons++;
      else if (a.item === "mast") ship.masts++;
      else ship.lives++;
      log(s, `${P.name} adds a ${a.item} to their ship at ${label(ship.sq)}.`, { who: me });
      return null;
    }
    case "stash": {
      if (P.hand.gold < R.stashGold) return `Stashing loot takes ${R.stashGold} gold.`;
      P.hand.gold -= R.stashGold;
      P.infamyCards++;
      log(s, `${P.name} stashes ${R.stashGold} gold for an Infamy card.`, { who: me, fx: { infamy: { player: me, from: "stash" } } });
      return null;
    }
    case "attack": {
      if (!isTarget(a.target)) return "Bad target.";
      const why = attackProblem(s, me, a.ship, a.target);
      if (why) return why;
      T.done.push(doneKey(false, a.ship, a.target));
      const def = targetOwner(s, a.target);
      if (def !== null && handTotal(s.players[def].hand) > 0) {
        s.pending = { kind: "bribeWindow", attacker: me, defender: def, ship: a.ship, target: a.target, offers: 0, lastOffer: null };
        log(s, `${P.name} prepares to attack ${targetName(s, a.target)}. ${nm(s, def)} may offer a bribe.`, { who: me, kind: "battle" });
        return null;
      }
      resolveBattle(s, a.ship, a.target);
      return null;
    }
    case "threaten": {
      if (!isTarget(a.target)) return "Bad target.";
      if (!validHand(a.demand, 10) || handTotal(a.demand) < 1) return "Demand 1 to 10 cards.";
      const why = attackProblem(s, me, a.ship, a.target, true);
      if (why) return why;
      const to = targetOwner(s, a.target)!;
      T.done.push(doneKey(true, a.ship, a.target));
      s.pending = { kind: "threat", from: me, to, ship: a.ship, target: a.target, demand: { ...a.demand } };
      log(s, `${P.name} threatens ${targetName(s, a.target)}: hand over ${fmtHand(a.demand)}, or else.`, { who: me, kind: "trade" });
      return null;
    }
    case "proposeTrade": {
      if (!Number.isInteger(a.to) || !s.players[a.to] || a.to === me) return "Trade with whom?";
      if (!validHand(a.give) || !validHand(a.get)) return "Bad offer.";
      if (handTotal(a.give) + handTotal(a.get) === 0) return "Offer something.";
      if (!hasCards(P.hand, a.give)) return "You don't have those cards.";
      if (!canTrade(s, me, a.to)) return "You need to be in their port, have them in yours, be next to them, or meet at a market.";
      s.pending = { kind: "trade", from: me, to: a.to, give: { ...a.give }, get: { ...a.get }, waiting: a.to, counters: 0 };
      log(s, `${P.name} offers ${nm(s, a.to)} a trade: ${fmtHand(a.give)} for ${fmtHand(a.get)}.`, { who: me, kind: "trade" });
      return null;
    }
    case "tableTrade": {
      if (!validHand(a.give) || !validHand(a.get)) return "Bad offer.";
      if (handTotal(a.give) + handTotal(a.get) === 0) return "Offer something.";
      if (!hasCards(P.hand, a.give)) return "You don't have those cards.";
      const partners = s.players.map((_, i) => i).filter((i) => canTrade(s, me, i));
      if (!partners.length) return "Nobody is in a position to trade with you.";
      const answers: Record<number, { answer: "waiting" }> = {};
      for (const i of partners) answers[i] = { answer: "waiting" };
      s.pending = { kind: "tableTrade", from: me, give: { ...a.give }, get: { ...a.get }, started: s.log.length, answers };
      log(s, `${P.name} offers the table ${fmtHand(a.give)} for ${fmtHand(a.get)} (${partners.map((i) => nm(s, i)).join(", ")}).`, { who: me, kind: "trade" });
      return null;
    }
    case "merchant": {
      const ship = myShip(a.ship);
      if (!ship) return "That's not your ship.";
      const k = portIsland(s, ship.sq);
      if (!k || board.islands[k].kind !== "merchant") return "Dock at a market first.";
      if (inStorm(s.storm, ship.sq)) return "The storm has closed this market.";
      if (!Array.isArray(a.give) || a.give.length !== 2 || !a.give.every(isRes) || !isRes(a.get)) return "Give 2 cards, get 1.";
      const give = countRes(a.give);
      if (!hasCards(P.hand, give)) return "You don't have those cards.";
      pay(P.hand, give);
      P.hand[a.get]++;
      log(s, `${P.name} trades ${fmtHand(give)} at ${board.islands[k].name} for 1 ${a.get}.`, {
        who: me, kind: "trade",
        fx: { moves: [moveOf(seatEnd(me), { market: k }, give), moveOf({ market: k }, seatEnd(me), { [a.get]: 1 })] },
      });
      return null;
    }
    case "dig": {
      const ship = myShip(a.ship);
      if (!ship) return "That's not your ship.";
      if (!Number.isInteger(a.site) || !canDig(s, ship, a.site)) return "Your ship must be on the dig site (or next to it, if it's on land).";
      dig(s, a.site, ship.id);
      return null;
    }
    case "rollForShip": {
      if (!T.shipless || T.shipless.rolled) return "You can't do that now.";
      T.shipless.rolled = true;
      const x = d6(s), y = d6(s);
      log(s, `${P.name} rolls for a ship: ${x} and ${y}${x === y ? ". Doubles! A ship is found." : "."}`, { dice: [x, y], who: me, fx: { roll: [x, y] } });
      if (x === y) giveShip(s, me);
      return null;
    }
    case "acquireShip": {
      if (!T.shipless || !T.shipless.rolled || T.shipless.acquired) return "You can't get a ship that way now.";
      switch (a.method) {
        case "build":
          if (!hasCards(P.hand, R.costs.ship)) return "You can't afford a ship.";
          pay(P.hand, R.costs.ship);
          log(s, `${P.name} builds a new ship.`, { who: me });
          break;
        case "infamy":
          if (P.infamyCards < 1) return "You have no Infamy cards.";
          P.infamyCards--;
          log(s, `${P.name} trades an Infamy card for a ship.`, { who: me });
          break;
        case "gold":
          if (P.hand.gold < R.shiplessGold) return `That takes ${R.shiplessGold} gold.`;
          P.hand.gold -= R.shiplessGold;
          log(s, `${P.name} buys a ship for ${R.shiplessGold} gold.`, { who: me });
          break;
        case "disown":
          if (!a.island || s.owners[a.island] !== me) return "Pick one of your islands.";
          s.owners[a.island] = null;
          log(s, `${P.name} abandons ${board.islands[a.island].name} for a ship.`, { who: me });
          break;
        default:
          return "Get a ship how?";
      }
      giveShip(s, me);
      return null;
    }
    case "endTurn": {
      if (shipsOf(s, me).length && T.rolled === null) return "Roll the sailing die first.";
      if (T.shipless && !T.shipless.rolled) return "Roll for a ship first.";
      log(s, `${P.name} ends their turn.`, { who: me });
      endTurnNow(s);
      return null;
    }
    default:
      return "You can't do that now.";
  }
}

function applyPending(s: GameState, me: number, a: Action, p: Pending): string | null {
  const responder = pendingResponder(p);
  switch (p.kind) {
    case "tableTrade": {
      if (me === p.from) {
        if (a.type === "cancel") {
          s.pending = null;
          log(s, `${nm(s, me)} withdraws the offer.`, { who: me, kind: "trade", fx: { deal: { kind: "trade", ok: false, title: "Offer withdrawn" } } });
          return null;
        }
        if (a.type !== "pickTrade") return "Pick a player to trade with, or withdraw the offer.";
        const ans = p.answers[a.with];
        if (!ans || (ans.answer !== "accept" && ans.answer !== "counter")) return "That player hasn't agreed to a deal.";
        const give = ans.answer === "counter" ? ans.give : p.give;
        const get = ans.answer === "counter" ? ans.get : p.get;
        if (!hasCards(s.players[me].hand, give)) return "You don't have the cards for that deal.";
        if (!hasCards(s.players[a.with].hand, get)) return "They no longer have the cards.";
        transfer(s, me, a.with, give);
        transfer(s, a.with, me, get);
        s.pending = null;
        log(s, `Trade done: ${nm(s, me)} gives ${fmtHand(give)}, ${nm(s, a.with)} gives ${fmtHand(get)}.`, {
          kind: "trade", fx: { deal: { kind: "trade", ok: true, title: "Trade done!" }, moves: [moveOf(seatEnd(me), seatEnd(a.with), give), moveOf(seatEnd(a.with), seatEnd(me), get)] },
        });
        treaty(s, me, a.with);
        return null;
      }
      const mine = p.answers[me];
      if (!mine) return "This offer isn't open to you.";
      if (mine.answer !== "waiting") return "You've already answered.";
      if (a.type === "respond") {
        if (a.answer === "accept" && !hasCards(s.players[me].hand, p.get)) return "You don't have the cards they ask for.";
        p.answers[me] = { answer: a.answer };
        log(s, `${nm(s, me)} ${a.answer === "accept" ? "accepts" : "declines"} the offer.`, { who: me, kind: "trade" });
        return null;
      }
      if (a.type === "counter") {
        if (!validHand(a.give) || !validHand(a.get) || handTotal(a.give) + handTotal(a.get) === 0) return "Bad offer.";
        if (!hasCards(s.players[me].hand, a.give)) return "You don't have those cards.";
        p.answers[me] = { answer: "counter", give: { ...a.get }, get: { ...a.give } };
        log(s, `${nm(s, me)} counters: ${fmtHand(a.give)} for ${fmtHand(a.get)}.`, { who: me, kind: "trade" });
        return null;
      }
      return "Accept, decline or counter the offer.";
    }
    case "trade": {
      const other = p.waiting === p.from ? p.to : p.from;
      if (a.type === "cancel" && me === other) {
        s.pending = null;
        log(s, `${nm(s, me)} withdraws the offer.`, { who: me, kind: "trade", fx: { deal: { kind: "trade", ok: false, title: "Offer withdrawn" } } });
        return null;
      }
      if (me !== responder) return "Waiting on a trade answer.";
      if (a.type === "respond") {
        if (a.answer === "reject") {
          s.pending = null;
          log(s, `${nm(s, me)} turns the trade down.`, { who: me, kind: "trade", fx: { deal: { kind: "trade", ok: false, title: "Trade declined" } } });
          return null;
        }
        if (!hasCards(s.players[p.from].hand, p.give) || !hasCards(s.players[p.to].hand, p.get)) return "Someone doesn't have the cards for this trade.";
        transfer(s, p.from, p.to, p.give);
        transfer(s, p.to, p.from, p.get);
        s.pending = null;
        log(s, `Trade done: ${nm(s, p.from)} gives ${fmtHand(p.give)}, ${nm(s, p.to)} gives ${fmtHand(p.get)}.`, {
          kind: "trade", fx: { deal: { kind: "trade", ok: true, title: "Trade done!" }, moves: [moveOf(seatEnd(p.from), seatEnd(p.to), p.give), moveOf(seatEnd(p.to), seatEnd(p.from), p.get)] },
        });
        treaty(s, p.from, p.to);
        return null;
      }
      if (a.type === "counter") {
        if (p.counters >= MAX_COUNTERS) return "No more counteroffers; accept or reject.";
        if (!validHand(a.give) || !validHand(a.get) || handTotal(a.give) + handTotal(a.get) === 0) return "Bad offer.";
        if (!hasCards(s.players[me].hand, a.give)) return "You don't have those cards.";
        if (me === p.to) { p.give = { ...a.get }; p.get = { ...a.give }; }
        else { p.give = { ...a.give }; p.get = { ...a.get }; }
        p.waiting = other;
        p.counters++;
        log(s, `${nm(s, me)} counters: ${fmtHand(a.give)} for ${fmtHand(a.get)}.`, { who: me, kind: "trade" });
        return null;
      }
      return "Accept, reject or counter the trade.";
    }
    case "threat": {
      if (a.type === "cancel" && me === p.from) {
        s.pending = null;
        log(s, `${nm(s, me)} drops the threat.`, { who: me, kind: "trade", fx: { deal: { kind: "threat", ok: false, title: "Threat dropped" } } });
        return null;
      }
      if (me !== responder || a.type !== "respond") return "Waiting on an answer to the threat.";
      if (a.answer === "accept") {
        if (!hasCards(s.players[me].hand, p.demand)) return "You don't have what they demand.";
        transfer(s, me, p.from, p.demand);
        s.pending = null;
        log(s, `${nm(s, me)} pays ${nm(s, p.from)} ${fmtHand(p.demand)}.`, { who: me, kind: "trade", fx: { deal: { kind: "threat", ok: true, title: "Threat paid" }, moves: [moveOf(seatEnd(me), seatEnd(p.from), p.demand)] } });
        treaty(s, p.from, me);
      } else {
        s.pending = null;
        log(s, `${nm(s, me)} refuses to pay.`, { who: me, kind: "trade", fx: { deal: { kind: "threat", ok: false, title: "Threat refused" } } });
      }
      return null;
    }
    case "bribeWindow": {
      if (me !== responder) return "Waiting on the defender.";
      if (a.type === "bribe") {
        if (!validHand(a.cards) || handTotal(a.cards) < 1) return "Offer at least one card.";
        if (!hasCards(s.players[me].hand, a.cards)) return "You don't have those cards.";
        s.pending = { kind: "bribeOffer", attacker: p.attacker, defender: me, ship: p.ship, target: p.target, offers: p.offers + 1, cards: { ...a.cards } };
        log(s, `${nm(s, me)} offers a bribe: ${fmtHand(a.cards)}.`, { who: me, kind: "trade" });
        return null;
      }
      if (a.type === "respond" && a.answer === "reject") {
        s.pending = null;
        resolveBattle(s, p.ship, p.target);
        return null;
      }
      return "Offer a bribe or fight.";
    }
    case "bribeOffer": {
      if (me !== responder || a.type !== "respond") return "Waiting on the attacker.";
      if (a.answer === "accept") {
        if (!hasCards(s.players[p.defender].hand, p.cards)) return "They no longer have those cards.";
        transfer(s, p.defender, p.attacker, p.cards);
        s.pending = null;
        log(s, `${nm(s, me)} takes the bribe and holds fire.`, { who: me, kind: "trade", fx: { deal: { kind: "bribe", ok: true, title: "Bribe accepted" }, moves: [moveOf(seatEnd(p.defender), seatEnd(p.attacker), p.cards)] } });
        treaty(s, p.attacker, p.defender);
        return null;
      }
      log(s, `${nm(s, me)} rejects the bribe.`, { who: me, kind: "trade", fx: { deal: { kind: "bribe", ok: false, title: "Bribe rejected" } } });
      if (p.offers >= MAX_BRIBES || handTotal(s.players[p.defender].hand) === 0) {
        s.pending = null;
        resolveBattle(s, p.ship, p.target);
      } else {
        s.pending = { kind: "bribeWindow", attacker: p.attacker, defender: p.defender, ship: p.ship, target: p.target, offers: p.offers, lastOffer: p.cards };
      }
      return null;
    }
    case "treasure": {
      if (me !== responder || a.type !== "treasure" || !a.choice || typeof a.choice !== "object") return "Choose for your treasure card.";
      const def = TREASURE_BY_ID[p.card];
      const ctx = makeCtx(s, p.ship);
      const ch = cleanChoice(a.choice);
      const why = def.check?.(ctx, ch) ?? null;
      if (why) return why;
      s.pending = null;
      def.resolve(ctx, ch);
      finishDig(s, p.site, p.card, p.depth);
      return null;
    }
    case "freeResource": {
      if (me !== responder || a.type !== "freeResource" || !isRes(a.res)) return "Take a resource.";
      s.players[me].hand[a.res]++;
      s.pending = null;
      log(s, `${nm(s, me)} scrapes together 1 ${a.res}.`, { who: me, fx: { moves: [moveOf(BANK, seatEnd(me), { [a.res]: 1 })] } });
      return null;
    }
    case "placeShip": {
      if (me !== responder || a.type !== "placeShip" || !p.options.includes(a.at)) return "Place your ship in one of your ports.";
      s.pending = null;
      addShip(s, me, a.at);
      log(s, `${nm(s, me)}'s new ship appears at ${label(a.at)}.`, { who: me });
      return null;
    }
  }
}

function cleanChoice(c: TreasureChoice): TreasureChoice {
  const out: TreasureChoice = {};
  if (Array.isArray(c.res) && c.res.length <= 4) out.res = c.res.filter(isRes);
  if (Number.isInteger(c.player)) out.player = c.player;
  if (Number.isInteger(c.ship)) out.ship = c.ship;
  if (Number.isInteger(c.sq)) out.sq = c.sq;
  if (typeof c.island === "string") out.island = c.island;
  if (typeof c.island2 === "string") out.island2 = c.island2;
  if (typeof c.option === "string") out.option = c.option;
  if (c.skip === true) out.skip = true;
  return out;
}

function isTarget(t: unknown): t is Target {
  if (!t || typeof t !== "object") return false;
  const x = t as Record<string, unknown>;
  return (x.kind === "ship" && Number.isInteger(x.id)) || (x.kind === "island" && typeof x.key === "string");
}

export function targetName(s: Pub & { players: { name: string }[] }, t: Target): string {
  if (t.kind === "island") return boardFor(s.mapId).islands[t.key]?.name ?? "an island";
  const x = s.ships.find((y) => y.id === t.id);
  return x ? `${s.players[x.owner].name}'s ship at ${label(x.sq)}` : "a ship";
}

export function countRes(list: Res[]): Hand {
  const h = emptyHand();
  for (const r of list) h[r]++;
  return h;
}

// ---------- views ----------

export function viewFor(s: GameState, viewer: number): GameView {
  return {
    id: s.id,
    mapId: s.mapId,
    settings: s.settings,
    phase: s.phase,
    you: viewer,
    players: s.players.map((p, i) => ({
      name: p.name, kind: p.kind, color: p.color,
      cards: handTotal(p.hand),
      hand: i === viewer ? { ...p.hand } : null,
      infamyCards: p.infamyCards,
      score: scoreOf(s, i),
    })),
    ships: s.ships.map((x) => ({ ...x })),
    owners: { ...s.owners },
    digs: [...s.digs],
    storm: s.storm,
    deckCount: s.deck.length,
    pick: structuredClone(s.pick),
    turn: structuredClone(s.turn),
    pending: s.pending ? structuredClone(s.pending) : null,
    log: s.log
      .filter((e) => !e.only || e.only.includes(viewer))
      .map((e) => {
        const out = e.n >= s.log.length - SNAP_SEND ? { ...e, only: undefined } : { ...e, only: undefined, snap: undefined };
        if (e.fx?.moves?.some((m) => m.secret)) {
          out.fx = { ...e.fx, moves: e.fx.moves.map(({ secret, ...m }) => (secret && !secret.includes(viewer) ? { ...m, cards: null } : m)) };
        }
        return out;
      }),
    winner: s.winner,
    turnCount: s.turnCount,
  };
}
