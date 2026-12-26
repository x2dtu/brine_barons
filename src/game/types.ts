import type { Sq } from "./board";

export type Res = "wood" | "iron" | "rum" | "gold";
export const RESOURCES: Res[] = ["wood", "iron", "rum", "gold"];
export type Hand = Record<Res, number>;
export type Item = "ship" | "cannon" | "mast" | "life";

export const emptyHand = (): Hand => ({ wood: 0, iron: 0, rum: 0, gold: 0 });

export interface Ship {
  id: number;
  owner: number;
  sq: Sq;
  lives: number;
  cannons: number;
  masts: number;
}

export interface PlayerState {
  name: string;
  kind: "human" | "ai";
  color: string;
  hand: Hand;
  /** Infamy cards held (stashed loot, sunk ships, treasure). */
  infamyCards: number;
}

export type Target = { kind: "ship"; id: number } | { kind: "island"; key: string };

/** Everything a treasure card choice can carry; each card reads the fields it needs. */
export interface TreasureChoice {
  res?: Res[];
  player?: number;
  ship?: number;
  sq?: Sq;
  island?: string;
  island2?: string;
  option?: string;
  skip?: boolean;
}

export type Pending =
  /** A trade offer. give/get are from `from`'s point of view; `waiting` must answer. */
  | { kind: "trade"; from: number; to: number; give: Hand; get: Hand; waiting: number; counters: number }
  /** An offer to every player `from` can trade with. Counters are stored from `from`'s point of view. */
  | { kind: "tableTrade"; from: number; give: Hand; get: Hand; started: number; answers: Record<number, TableAnswer> }
  | { kind: "threat"; from: number; to: number; ship: number; target: Target; demand: Hand }
  /** An attack was declared; the defender may offer a bribe or fight. */
  | { kind: "bribeWindow"; attacker: number; defender: number; ship: number; target: Target; offers: number; lastOffer: Hand | null }
  /** The defender offered a bribe; the attacker accepts or rejects it. */
  | { kind: "bribeOffer"; attacker: number; defender: number; ship: number; target: Target; offers: number; cards: Hand }
  /** The active player owes a choice for a treasure card they drew. */
  | { kind: "treasure"; player: number; ship: number; card: string; site: number; depth: number }
  /** Shipless captain with nothing: take one resource of your choice. */
  | { kind: "freeResource"; player: number }
  /** Choose a port for a newly acquired ship. */
  | { kind: "placeShip"; player: number; options: Sq[] };

export type TableAnswer =
  | { answer: "waiting" }
  | { answer: "accept" }
  | { answer: "reject" }
  | { answer: "counter"; give: Hand; get: Hand };

export interface TurnState {
  player: number;
  /** Sailing die result, once rolled. */
  rolled: number | null;
  /** Spaces of the die roll left to share among the fleet. */
  pool: number;
  /** Mast moves left per ship (masts the ship had when the die was rolled). */
  mastLeft: Record<number, number>;
  /** Ships that can't move this turn (built after the roll). */
  frozen: number[];
  /** "ship>target" keys for attacks and threats already made this turn. */
  done: string[];
  treaties: number[];
  /** Captain-without-a-ship procedure, or null for a normal turn. */
  shipless: { rolled: boolean; acquired: boolean } | null;
  /** Set when the turn must end as soon as nothing is pending. */
  endNow: boolean;
}

/** Public board state right after a log entry, so clients can play events back one at a time. */
export interface Snap {
  ships: Ship[];
  owners: Record<string, number | null>;
  storm: Sq;
  digs: Sq[];
  players: { cards: number; infamyCards: number; score: number }[];
  turn: number;
}

/** Where cards come from or go to in a card animation. */
export type CardEnd = { seat: number } | { market: string } | { bank: true };

/** Cards moving in one direction. `cards` is null for viewers who may not know which cards they were. */
export interface CardMove {
  from: CardEnd;
  to: CardEnd;
  n: number;
  cards: Res[] | null;
  /** Seats allowed to see the cards (server-side; others get cards: null). Unset = public. */
  secret?: number[];
}

/** What to animate for a log entry. */
export interface Fx {
  moves?: CardMove[];
  /** A trade, threat or bribe was settled (success or not), for the result popup. */
  deal?: { kind: "trade" | "threat" | "bribe"; ok: boolean; title: string };
  /** Harbor Embargo: the named resource. */
  embargo?: Res;
  /** A ship sailed along this path (from its previous square). */
  path?: Sq[];
  ship?: number;
  roll?: number[];
  battle?: { att: number; def: number | null; target: string; a: number; ab: number; d: number; db: number; win: boolean };
  card?: string;
  hit?: number;
  sunk?: { sq: Sq; owner: number };
  flag?: string;
  storm?: { from: Sq; to: Sq };
  dig?: Sq;
  /** Resource cards drawn from the facedown deck (public: how many). */
  draw?: { player: number; n: number };
  /** Which cards you drew (only in your private entry). */
  drawn?: Res[];
  /** An Infamy card was gained. */
  infamy?: { player: number; from: "stash" | "other" };
}

export interface LogEntry {
  n: number;
  snap?: Snap;
  fx?: Fx;
  text: string;
  /** If set, only these seats can see this entry. */
  only?: number[];
  dice?: number[];
  /** Seat the entry is about, for coloring. */
  who?: number;
  kind?: "turn" | "battle" | "treasure" | "storm" | "trade" | "win" | "info";
}

export interface GameSettings {
  mapId: string;
  winTarget: number;
  slowAi: boolean;
}

export interface GameState {
  /** Unique per game (the seed). */
  id: number;
  mapId: string;
  settings: GameSettings;
  phase: "pick" | "play" | "over";
  players: PlayerState[];
  ships: Ship[];
  nextShipId: number;
  /** Island key -> owner seat (resource islands only). */
  owners: Record<string, number | null>;
  /** Dig site squares (treasure markers). */
  digs: Sq[];
  /** Storm center square. */
  storm: Sq;
  /** Treasure deck, top first. Server-only. */
  deck: string[];
  pick: { order: number[]; idx: number; rolls: number[] };
  turn: TurnState;
  pending: Pending | null;
  log: LogEntry[];
  winner: number | null;
  rng: number;
  /** Scripted dice for tests (used before the RNG). */
  script: number[];
  turnCount: number;
}

export type Action =
  | { type: "pickIsland"; island: string }
  | { type: "roll" }
  | { type: "sail"; ship: number; path: Sq[]; toll?: Res[] }
  | { type: "build"; item: Item; ship?: number; at?: Sq }
  | { type: "stash" }
  | { type: "attack"; ship: number; target: Target }
  | { type: "threaten"; ship: number; target: Target; demand: Hand }
  | { type: "proposeTrade"; to: number; give: Hand; get: Hand }
  | { type: "tableTrade"; give: Hand; get: Hand }
  /** Table trade: complete it with one player who accepted or countered. */
  | { type: "pickTrade"; with: number }
  | { type: "merchant"; ship: number; give: Res[]; get: Res }
  | { type: "dig"; ship: number; site: number }
  | { type: "respond"; answer: "accept" | "reject" }
  | { type: "counter"; give: Hand; get: Hand }
  | { type: "bribe"; cards: Hand }
  | { type: "cancel" }
  | { type: "treasure"; choice: TreasureChoice }
  | { type: "freeResource"; res: Res }
  | { type: "placeShip"; at: Sq }
  | { type: "rollForShip" }
  | { type: "acquireShip"; method: "build" | "infamy" | "gold" | "disown"; island?: string }
  | { type: "endTurn" };

export interface PlayerView {
  name: string;
  kind: "human" | "ai";
  color: string;
  cards: number;
  /** Only your own hand. */
  hand: Hand | null;
  infamyCards: number;
  score: number;
}

export interface GameView {
  id: number;
  mapId: string;
  settings: GameSettings;
  phase: GameState["phase"];
  you: number;
  players: PlayerView[];
  ships: Ship[];
  owners: Record<string, number | null>;
  digs: Sq[];
  storm: Sq;
  deckCount: number;
  pick: GameState["pick"];
  turn: TurnState;
  pending: Pending | null;
  log: LogEntry[];
  winner: number | null;
  turnCount: number;
}
