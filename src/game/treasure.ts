import type { Board, Sq } from "./board";
import type { Fx, GameState, Res, Ship, TreasureChoice } from "./types";
import { RESOURCES } from "./types";

/** What the engine lets a treasure card do. Treasure effects use only this, so new cards are easy to add. */
export interface Ctx {
  s: GameState;
  board: Board;
  /** The player who drew the card. */
  me: number;
  /** The ship that dug it up (null if it has sunk). */
  ship: Ship | null;
  others(): number[];
  /** True if `p` can be targeted (not you, not under treaty). */
  targetable(p: number): boolean;
  gain(p: number, r: Res, n: number): void;
  /** Removes up to n; returns how many were removed. */
  lose(p: number, r: Res, n: number): number;
  cards(p: number): number;
  /** Moves up to n of a resource from one player to another; returns how many moved. */
  move(from: number, to: number, r: Res, n: number): number;
  /** Takes one card at random from p's hand and gives it to `to`; returns it. */
  stealRandom(p: number, to: number): Res | null;
  damage(ship: Ship, n: number): void;
  heal(ship: Ship, n: number): number;
  upgrade(ship: Ship, item: "cannon" | "mast"): boolean;
  infamy(p: number, n: number): void;
  relocate(ship: Ship, to: Sq): void;
  compass(): Sq;
  moveStorm(center: Sq): void;
  inStorm(sq: Sq): boolean;
  freeSea(sq: Sq): boolean;
  enemyShips(): Ship[];
  setOwner(island: string, p: number | null): void;
  d6(): number;
  endTurn(): void;
  log(text: string, extra?: { only?: number[]; dice?: number[]; fx?: Fx }): void;
  name(p: number): string;
}

export type ChoiceKind =
  | "res2" | "res1" | "discard2" | "player" | "enemyShip" | "sea" | "stormCenter" | "tax" | "deed" | "siren";

export interface TreasureDef {
  id: string;
  name: string;
  text: string;
  count: number;
  group: "gold" | "resource" | "upgrade" | "infamy" | "steal" | "move" | "attack" | "gamble" | "bad";
  choice?: ChoiceKind;
  /** Whether a choice is possible right now. If not, the card resolves with no choice. */
  canChoose?: (c: Ctx) => boolean;
  /** Returns an error if the choice isn't allowed. */
  check?: (c: Ctx, ch: TreasureChoice) => string | null;
  resolve: (c: Ctx, ch: TreasureChoice | null) => void;
}

const gold = (id: string, name: string, n: number, count: number): TreasureDef => ({
  id, name, count, group: "gold", text: `Gain ${n} gold.`,
  resolve: (c) => { c.gain(c.me, "gold", n); c.log(`${c.name(c.me)} gains ${n} gold.`); },
});

const isRes = (r: unknown): r is Res => RESOURCES.includes(r as Res);
const victims = (c: Ctx) => c.others().filter((p) => c.targetable(p));
const enemyTargets = (c: Ctx) => c.enemyShips().filter((x) => c.targetable(x.owner));

function pickVictimShip(c: Ctx, ch: TreasureChoice): string | null {
  const t = enemyTargets(c).find((x) => x.id === ch.ship);
  return t ? null : "Pick an enemy ship you can target.";
}

export const TREASURE: TreasureDef[] = [
  gold("coins", "Loose Coins", 1, 7),
  gold("doubloons", "Chest of Doubloons", 2, 8),
  gold("hoard", "Captain's Hoard", 3, 5),
  gold("vault", "Sunken Vault", 5, 1),
  {
    id: "bargain", name: "Devil's Bargain", count: 1, group: "gold",
    text: "Gain 4 gold. This ship loses a life.",
    resolve: (c) => {
      c.gain(c.me, "gold", 4);
      c.log(`${c.name(c.me)} gains 4 gold, and the ship pays in blood.`);
      if (c.ship) c.damage(c.ship, 1);
    },
  },
  {
    id: "crate", name: "Shipwright's Crate", count: 1, group: "resource", text: "Gain 1 wood and 1 iron.",
    resolve: (c) => { c.gain(c.me, "wood", 1); c.gain(c.me, "iron", 1); c.log(`${c.name(c.me)} gains 1 wood and 1 iron.`); },
  },
  {
    id: "rumcache", name: "Rum Cache", count: 1, group: "resource", text: "Gain 2 rum.",
    resolve: (c) => { c.gain(c.me, "rum", 2); c.log(`${c.name(c.me)} gains 2 rum.`); },
  },
  {
    id: "cargo", name: "Mixed Cargo", count: 1, group: "resource", choice: "res2",
    text: "Gain any 2 resources of your choice.",
    check: (_c, ch) => (ch.res?.length === 2 && ch.res.every(isRes) ? null : "Pick 2 resources."),
    resolve: (c, ch) => {
      for (const r of ch!.res!) c.gain(c.me, r, 1);
      c.log(`${c.name(c.me)} takes ${ch!.res!.join(" and ")}.`);
    },
  },
  {
    id: "cannon", name: "Salvaged Cannon", count: 1, group: "upgrade", text: "Add a cannon to this ship (if it has room).",
    resolve: (c) => {
      const ok = !!c.ship && c.upgrade(c.ship, "cannon");
      c.log(ok ? `${c.name(c.me)}'s ship mounts a salvaged cannon.` : "No room for another cannon; it sinks to the seabed.");
    },
  },
  {
    id: "mast", name: "Spare Mast", count: 2, group: "upgrade", text: "Add a mast to this ship (if it has room).",
    resolve: (c) => {
      const ok = !!c.ship && c.upgrade(c.ship, "mast");
      c.log(ok ? `${c.name(c.me)}'s ship raises a spare mast.` : "No room for another mast; it drifts away.");
    },
  },
  {
    id: "surgeon", name: "Ship's Surgeon", count: 1, group: "upgrade", text: "Restore this ship to full lives.",
    resolve: (c) => {
      const n = c.ship ? c.heal(c.ship, 99) : 0;
      c.log(n ? `${c.name(c.me)}'s ship is patched up (+${n} ${n === 1 ? "life" : "lives"}).` : "The surgeon finds nothing to mend.");
    },
  },
  {
    id: "tale", name: "Tall Tale", count: 1, group: "infamy", text: "Gain 1 Infamy card.",
    resolve: (c) => { c.infamy(c.me, 1); c.log(`Tales of ${c.name(c.me)} spread: +1 Infamy card.`, { fx: { infamy: { player: c.me, from: "other" } } }); },
  },
  {
    id: "pickpocket", name: "Pickpocket", count: 2, group: "steal", choice: "player",
    text: "Steal 1 random resource from a player.",
    canChoose: (c) => victims(c).some((p) => c.cards(p) > 0),
    check: (c, ch) => (ch.player !== undefined && victims(c).includes(ch.player) && c.cards(ch.player) > 0 ? null : "Pick a player with cards."),
    resolve: (c, ch) => {
      if (!ch) return c.log("Nobody has anything worth pinching.");
      const r = c.stealRandom(ch.player!, c.me);
      c.log(`${c.name(c.me)} pickpockets a card from ${c.name(ch.player!)}.`);
      if (r) c.log(`It's ${r}.`, { only: [c.me, ch.player!] });
    },
  },
  {
    id: "embargo", name: "Harbor Embargo", count: 1, group: "steal", choice: "res1",
    text: "Name a resource. Every other player hands you all of it.",
    check: (_c, ch) => (ch.res?.length === 1 && isRes(ch.res[0]) ? null : "Name one resource."),
    resolve: (c, ch) => {
      const r = ch!.res![0];
      c.log(`${c.name(c.me)} declares an embargo on ${r}!`, { fx: { embargo: r } });
      let total = 0;
      for (const p of victims(c)) {
        const n = c.move(p, c.me, r, 99);
        if (n) { total += n; c.log(`${c.name(p)} hands over ${n} ${r}.`); }
      }
      c.log(`${c.name(c.me)} collects ${total} ${r} from the embargo.`);
    },
  },
  {
    id: "heist", name: "Lifeline Heist", count: 1, group: "steal", choice: "enemyShip",
    text: "An enemy ship loses a life and this ship gains one (up to its maximum).",
    canChoose: (c) => enemyTargets(c).length > 0,
    check: pickVictimShip,
    resolve: (c, ch) => {
      if (!ch) return c.log("No enemy ship to rob.");
      const t = c.s.ships.find((x) => x.id === ch.ship)!;
      const healed = c.ship ? c.heal(c.ship, 1) : 0;
      c.log(`${c.name(c.me)} steals a life from ${c.name(t.owner)}'s ship${healed ? "" : " (but has no room for it)"}.`);
      c.damage(t, 1);
    },
  },
  {
    id: "winds", name: "Trade Winds", count: 1, group: "move", choice: "sea",
    text: "Move this ship to any open sea square (no storm toll).",
    canChoose: (c) => !!c.ship,
    check: (c, ch) => (ch.sq !== undefined && c.freeSea(ch.sq) ? null : "Pick an empty sea square."),
    resolve: (c, ch) => {
      if (!ch || !c.ship) return c.log("The winds blow, but no ship catches them.");
      c.relocate(c.ship, ch.sq!);
      c.log(`${c.name(c.me)}'s ship rides the trade winds.`);
    },
  },
  {
    id: "stormcaller", name: "Storm Caller", count: 1, group: "move", choice: "stormCenter",
    text: "Move the storm: pick its new center square.",
    check: (c, ch) => (ch.sq !== undefined && Number.isInteger(ch.sq) && ch.sq >= 0 && ch.sq < c.board.kind.length ? null : "Pick a square."),
    resolve: (c, ch) => { c.moveStorm(ch!.sq!); c.log(`${c.name(c.me)} calls the storm.`); },
  },
  {
    id: "siren", name: "Siren's Song", count: 1, group: "move", choice: "siren",
    text: "Lure an enemy ship to an empty sea square inside the storm (no storm toll).",
    canChoose: (c) => enemyTargets(c).length > 0 && stormSeas(c).length > 0,
    check: (c, ch) => pickVictimShip(c, ch) ?? (ch.sq !== undefined && stormSeas(c).includes(ch.sq) ? null : "Pick an empty sea square in the storm."),
    resolve: (c, ch) => {
      if (!ch) return c.log("The siren sings to empty water.");
      const t = c.s.ships.find((x) => x.id === ch.ship)!;
      c.relocate(t, ch.sq!);
      c.log(`${c.name(t.owner)}'s ship is lured into the storm.`);
    },
  },
  {
    id: "deed", name: "Forged Deed", count: 1, group: "move", choice: "deed",
    text: "You may swap ownership of one of your islands with an enemy's island.",
    canChoose: (c) => myIslands(c).length > 0 && enemyIslands(c).length > 0,
    check: (c, ch) => {
      if (ch.skip) return null;
      if (!ch.island || !myIslands(c).includes(ch.island)) return "Pick one of your islands.";
      if (!ch.island2 || !enemyIslands(c).includes(ch.island2)) return "Pick an enemy island you can target.";
      return null;
    },
    resolve: (c, ch) => {
      if (!ch || ch.skip) return c.log(`${c.name(c.me)} tucks the forged deed away unused.`);
      const other = c.s.owners[ch.island2!]!;
      c.setOwner(ch.island!, other);
      c.setOwner(ch.island2!, c.me);
      c.log(`${c.name(c.me)} swaps ${c.board.islands[ch.island!].name} for ${c.name(other)}'s ${c.board.islands[ch.island2!].name}.`);
    },
  },
  {
    id: "broadside", name: "Broadside from the Fog", count: 1, group: "attack", choice: "enemyShip",
    text: "An enemy ship of your choice loses a life (no Infamy if it sinks).",
    canChoose: (c) => enemyTargets(c).length > 0,
    check: pickVictimShip,
    resolve: (c, ch) => {
      if (!ch) return c.log("The guns roar at nothing.");
      const t = c.s.ships.find((x) => x.id === ch.ship)!;
      c.log(`Cannon fire from the fog hits ${c.name(t.owner)}'s ship.`);
      c.damage(t, 1);
    },
  },
  {
    id: "double", name: "Double or Nothing", count: 1, group: "gamble", choice: "player",
    text: "Pick an enemy. You both roll; if you win (ties are yours) take all their gold, otherwise they take all yours.",
    canChoose: (c) => victims(c).length > 0,
    check: (c, ch) => (ch.player !== undefined && victims(c).includes(ch.player) ? null : "Pick an enemy."),
    resolve: (c, ch) => {
      if (!ch) return c.log("Nobody to gamble with.");
      const p = ch.player!;
      const a = c.d6(), b = c.d6();
      if (a >= b) {
        const n = c.move(p, c.me, "gold", 99);
        c.log(`${c.name(c.me)} rolls ${a} vs ${b} and wins ${n} gold from ${c.name(p)}.`, { dice: [a, b] });
      } else {
        const n = c.move(c.me, p, "gold", 99);
        c.log(`${c.name(c.me)} rolls ${a} vs ${b} and loses ${n} gold to ${c.name(p)}.`, { dice: [a, b] });
      }
    },
  },
  {
    id: "trap", name: "Booby Trap", count: 1, group: "bad", text: "This ship loses a life.",
    resolve: (c) => { c.log("The chest was rigged!"); if (c.ship) c.damage(c.ship, 1); },
  },
  {
    id: "idol", name: "Cursed Idol", count: 1, group: "bad", choice: "discard2",
    text: "Discard 2 resources of your choice.",
    canChoose: (c) => c.cards(c.me) > 2,
    check: (c, ch) => {
      if (ch.res?.length !== 2 || !ch.res.every(isRes)) return "Pick 2 cards to discard.";
      const h = { ...c.s.players[c.me].hand };
      for (const r of ch.res) if (h[r]-- <= 0) return "You don't have those cards.";
      return null;
    },
    resolve: (c, ch) => {
      if (ch) for (const r of ch.res!) c.lose(c.me, r, 1);
      else for (const r of RESOURCES) c.lose(c.me, r, 99);
      c.log(`The idol's curse costs ${c.name(c.me)} ${ch ? 2 : "every"} card${ch ? "s" : ""}.`);
    },
  },
  {
    id: "kraken", name: "Kraken", count: 1, group: "bad",
    text: "A kraken drags this ship to a random spot. Your turn ends.",
    resolve: (c) => {
      if (c.ship) { c.relocate(c.ship, c.compass()); c.log(`A kraken drags ${c.name(c.me)}'s ship away!`); }
      c.endTurn();
    },
  },
  {
    id: "tax", name: "Tax Collector", count: 1, group: "bad", choice: "tax",
    text: "Hand over all your gold, or this ship loses a life. No gold means the life.",
    canChoose: (c) => c.s.players[c.me].hand.gold > 0 && !!c.ship,
    check: (_c, ch) => (ch.option === "gold" || ch.option === "life" ? null : "Pay gold or lose a life."),
    resolve: (c, ch) => {
      if (ch?.option === "gold") {
        const n = c.lose(c.me, "gold", 99);
        return c.log(`${c.name(c.me)} pays the tax collector ${n} gold.`);
      }
      c.log(`${c.name(c.me)} refuses the tax collector and takes a hit.`);
      if (c.ship) c.damage(c.ship, 1);
    },
  },
];

function stormSeas(c: Ctx): Sq[] {
  const out: Sq[] = [];
  for (let s = 0; s < c.board.kind.length; s++) if (c.inStorm(s) && c.freeSea(s)) out.push(s);
  return out;
}
const myIslands = (c: Ctx) => Object.keys(c.s.owners).filter((k) => c.s.owners[k] === c.me);
const enemyIslands = (c: Ctx) =>
  Object.keys(c.s.owners).filter((k) => { const o = c.s.owners[k]; return o !== null && o !== c.me && c.targetable(o); });

export const TREASURE_BY_ID: Record<string, TreasureDef> = Object.fromEntries(TREASURE.map((t) => [t.id, t]));

export function buildDeck(): string[] {
  return TREASURE.flatMap((t) => Array.from({ length: t.count }, () => t.id));
}
