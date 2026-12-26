import { parseLabel, label, type Sq } from "./board";
import { applyAction, clampSettings, createGame, viewFor } from "./engine";
import { type Action, type GameState, type Hand, type Ship, emptyHand } from "./types";
import { MAPS } from "./maps";
import { TEST_BARRIERS } from "./maps/testBarriers";

// Tests may use the barrier map; it is only registered where the sandbox is loaded.
MAPS[TEST_BARRIERS.id] = TEST_BARRIERS;

export const at = (l: string): Sq => {
  const q = parseLabel(l);
  if (q === null) throw new Error(`bad square ${l}`);
  return q;
};

/** A game in play with a hand-built position, for rules tests. */
export class Sandbox {
  s: GameState;
  constructor(players = 2, settings: Parameters<typeof clampSettings>[0] = {}) {
    this.s = createGame(Array.from({ length: players }, (_, i) => ({ name: `P${i}`, kind: "human" as const })), clampSettings(settings), 7);
    const s = this.s;
    s.phase = "play";
    s.ships = [];
    for (const k of Object.keys(s.owners)) s.owners[k] = null;
    s.digs = [];
    s.storm = at("A18");
    s.log = [];
    s.turn = { player: 0, rolled: null, pool: 0, mastLeft: {}, frozen: [], done: [], treaties: [], shipless: null, endNow: false };
  }
  ship(owner: number, where: string, extra: Partial<Ship> = {}): Ship {
    const x: Ship = { id: this.s.nextShipId++, owner, sq: at(where), lives: 3, cannons: 0, masts: 0, ...extra };
    this.s.ships.push(x);
    return x;
  }
  own(key: string, p: number | null) { this.s.owners[key] = p; return this; }
  hand(p: number, h: Partial<Hand>) { this.s.players[p].hand = { ...emptyHand(), ...h }; return this; }
  dice(...d: number[]) { this.s.script.push(...d); return this; }
  deck(...ids: string[]) { this.s.deck = ids; return this; }
  storm(where: string) { this.s.storm = at(where); return this; }
  /** Apply an action that must succeed. */
  act(p: number, a: Action) {
    const err = applyAction(this.s, p, a);
    if (err) throw new Error(`expected ${a.type} to succeed: ${err}`);
    return this;
  }
  /** Apply an action that must fail; returns the error. */
  fail(p: number, a: Action): string {
    const err = applyAction(this.s, p, a);
    if (!err) throw new Error(`expected ${a.type} to fail`);
    return err;
  }
  roll(d: number, p = 0) { return this.dice(d).act(p, { type: "roll" }); }
  sail(p: number, ship: Ship, ...path: string[]) { return this.act(p, { type: "sail", ship: ship.id, path: path.map(at) }); }
  where(ship: Ship) { return label(ship.sq); }
  alive(ship: Ship) { return this.s.ships.includes(ship); }
  view(p: number) { return viewFor(this.s, p); }
  text() { return this.s.log.map((e) => e.text).join("\n"); }
}
