// Rules tests: npm test
import assert from "node:assert/strict";
import { Sandbox, at } from "../src/game/sandbox";
import { boardFor, createGame, clampSettings, applyAction, viewFor, scoreOf, actingPlayers, canTrade } from "../src/game/engine";
import { portEntries, label } from "../src/game/board";
import { buildDeck, TREASURE } from "../src/game/treasure";
import { emptyHand, type Hand } from "../src/game/types";
import { nextRandom } from "../src/game/rng";
import { nothingLeft } from "../src/game/helpers";

const tests: [string, () => void][] = [];
const test = (name: string, fn: () => void) => tests.push([name, fn]);
const h = (x: Partial<Hand>): Hand => ({ ...emptyHand(), ...x });

// ---------- map ----------
test("map compiles with 8 starting islands and 2 markets", () => {
  const b = boardFor("brine-reach");
  const isl = Object.values(b.islands);
  assert.equal(isl.filter((i) => i.kind === "resource" && i.skulls === 1).length, 8);
  assert.equal(isl.filter((i) => i.kind === "merchant").length, 2);
  assert.deepEqual(portEntries(b, at("B8")), ["S"]);
  assert.deepEqual(portEntries(b, at("C3")), ["E", "S"]);
  assert.equal(b.barrierList.length, 0);
  assert.equal(b.kind.filter((k) => k === "rock").length, 4);
});

test("treasure deck: half of the cards are gold", () => {
  const deck = buildDeck();
  const gold = TREASURE.filter((t) => t.group === "gold").reduce((n, t) => n + t.count, 0);
  assert.equal(deck.length, 44);
  assert.equal(gold, 22);
});

// ---------- setup ----------
test("picking goes counter-clockwise; the last picker starts; 3 cards each", () => {
  const s = createGame([0, 1, 2, 3].map((i) => ({ name: `P${i}`, kind: "human" as const })), clampSettings({}), 3, { script: [2, 6, 1, 3] });
  assert.deepEqual(s.pick.order, [1, 0, 3, 2]);
  for (const [p, k] of [[1, "a"], [0, "b"], [3, "c"], [2, "d"]] as const) assert.equal(applyAction(s, p, { type: "pickIsland", island: k }), null);
  assert.equal(s.phase, "play");
  assert.equal(s.turn.player, 2);
  // 3 starting cards each, plus the first player's income for their island.
  s.players.forEach((p, i) => assert.equal(p.hand.wood + p.hand.iron + p.hand.rum + p.hand.gold, i === 2 ? 4 : 3));
  assert.equal(s.ships.length, 4);
});

test("only one-skull islands can be picked; storm starts off starting ports", () => {
  const s = createGame([{ name: "A", kind: "human" }, { name: "B", kind: "human" }], clampSettings({}), 9, { script: [6, 1] });
  assert.ok(applyAction(s, 0, { type: "pickIsland", island: "k" }));
  const b = boardFor(s.mapId);
  for (let seed = 0; seed < 200; seed++) {
    const g = createGame([{ name: "A", kind: "ai" }, { name: "B", kind: "ai" }], clampSettings({}), seed);
    for (const i of Object.values(b.islands)) if (i.kind === "resource" && i.skulls === 1)
      for (const q of i.ports) assert.ok(!(Math.abs(Math.floor(q / 18) - Math.floor(g.storm / 18)) <= 1 && Math.abs((q % 18) - (g.storm % 18)) <= 1));
  }
});

// ---------- sailing ----------
test("the die roll is shared by the fleet; masts move first", () => {
  const sb = new Sandbox();
  const a = sb.ship(0, "D1", { masts: 1 });
  const b = sb.ship(0, "I1");
  sb.roll(3);
  sb.sail(0, a, "D2", "D3");
  assert.equal(sb.s.turn.pool, 2);
  sb.sail(0, b, "I2", "I3");
  assert.match(sb.fail(0, { type: "sail", ship: b.id, path: [at("I4")] }), /Not enough/);
});

test("can't sail diagonally, over land, through barriers or through ships", () => {
  const sb = new Sandbox(2, { mapId: "test-barriers" });
  const a = sb.ship(0, "B5");
  sb.ship(1, "D4");
  sb.roll(6);
  assert.match(sb.fail(0, { type: "sail", ship: a.id, path: [at("C6")] }), /diagonal/);
  assert.match(sb.fail(0, { type: "sail", ship: a.id, path: [at("B6")] }), /Land/); // barrier B5/B6
  assert.match(sb.fail(0, { type: "sail", ship: a.id, path: [at("C5"), at("D5")] }), /Land/); // island
  assert.match(sb.fail(0, { type: "sail", ship: a.id, path: [at("B4"), at("C4"), at("D4")] }), /in the way/);
});

test("rolling a 1 moves the storm", () => {
  const sb = new Sandbox();
  sb.ship(0, "D1");
  sb.roll(1);
  assert.match(sb.text(), /storm moves/);
  assert.equal(sb.s.turn.pool, 1);
});

test("crossing the storm border costs 2 cards; moving inside is free", () => {
  // Storm centered on I3 covers H2-J4. Ship at H1 sails into H2 (cross), then I2 (inside), then I1 (cross out).
  const sb = new Sandbox().storm("I3");
  const a = sb.ship(0, "H1");
  sb.hand(0, { wood: 1, rum: 1, gold: 1 }).roll(6);
  assert.match(sb.fail(0, { type: "sail", ship: a.id, path: [at("H2")] }), /storm border/);
  sb.act(0, { type: "sail", ship: a.id, path: [at("H2"), at("I2")], toll: ["wood", "rum"] });
  assert.deepEqual(sb.s.players[0].hand, h({ gold: 1 }));
  assert.match(sb.fail(0, { type: "sail", ship: a.id, path: [at("I1")], toll: ["gold"] }), /storm|cards/);
});

test("a ship built after the roll can't sail; a mast built after the roll doesn't add moves", () => {
  const sb = new Sandbox().own("p", 0);
  const a = sb.ship(0, "D1");
  sb.hand(0, { wood: 3, iron: 1, gold: 2, rum: 2 }).roll(1);
  sb.act(0, { type: "build", item: "ship", at: at("F2") });
  const b = sb.s.ships.at(-1)!;
  assert.match(sb.fail(0, { type: "sail", ship: b.id, path: [at("G2")] }), /built after/);
  sb.act(0, { type: "build", item: "mast", ship: a.id });
  sb.sail(0, a, "D2");
  assert.match(sb.fail(0, { type: "sail", ship: a.id, path: [at("D3")] }), /Not enough/);
});

test("new ships go in a free own port or next to an own ship; max 3", () => {
  const sb = new Sandbox().own("p", 0);
  sb.ship(0, "J10");
  sb.hand(0, { wood: 8, iron: 4, gold: 8 });
  assert.match(sb.fail(0, { type: "build", item: "ship", at: at("A1") }), /Place it/);
  sb.act(0, { type: "build", item: "ship", at: at("F2") });
  sb.act(0, { type: "build", item: "ship", at: at("J11") });
  assert.match(sb.fail(0, { type: "build", item: "ship", at: at("J9") }), /limited/);
});

// ---------- battles ----------
test("island attack: ties go to the attacker and the flag changes", () => {
  const sb = new Sandbox().own("g", 1);
  const a = sb.ship(0, "D6", { cannons: 1 });
  sb.dice(2, 1).act(0, { type: "attack", ship: a.id, target: { kind: "island", key: "g" } }); // P1 has no cards: no bribe window
  assert.equal(sb.s.owners.g, 0); // 2+1 = 3 vs 1+2 = 3
  assert.match(sb.fail(0, { type: "attack", ship: a.id, target: { kind: "island", key: "g" } }), /already own/);
});

test("losing at an owned island costs a life; sinking there gives the owner an Infamy card", () => {
  const sb = new Sandbox().own("k", 1);
  const a = sb.ship(0, "F9", { lives: 1 });
  sb.ship(0, "A1");
  sb.dice(1, 6).act(0, { type: "attack", ship: a.id, target: { kind: "island", key: "k" } });
  assert.ok(!sb.alive(a));
  assert.equal(sb.s.players[1].infamyCards, 1);
});

test("each ship attacks a given target once per turn; another ship may", () => {
  const sb = new Sandbox();
  const a = sb.ship(0, "D6");
  const b = sb.ship(0, "C6");
  sb.dice(1, 6).act(0, { type: "attack", ship: a.id, target: { kind: "island", key: "g" } });
  assert.match(sb.fail(0, { type: "attack", ship: a.id, target: { kind: "island", key: "g" } }), /already attacked/);
  assert.match(sb.fail(0, { type: "attack", ship: b.id, target: { kind: "island", key: "g" } }), /port/);
});

test("ship battle: sinking a ship gives an Infamy card, even to the defender", () => {
  const sb = new Sandbox();
  const a = sb.ship(0, "D2", { lives: 1 });
  sb.ship(0, "A1");
  const b = sb.ship(1, "D3", { cannons: 2 });
  sb.dice(3, 2).act(0, { type: "attack", ship: a.id, target: { kind: "ship", id: b.id } });
  assert.ok(!sb.alive(a));
  assert.equal(sb.s.players[1].infamyCards, 1);
});

test("can't attack across a barrier or the storm border", () => {
  const sb = new Sandbox(2, { mapId: "test-barriers" });
  const a = sb.ship(0, "B5");
  const b = sb.ship(1, "B6");
  assert.match(sb.fail(0, { type: "attack", ship: a.id, target: { kind: "ship", id: b.id } }), /next to/);
  const c = sb.ship(1, "C4").id;
  sb.storm("D4");
  sb.ship(0, "B4");
  assert.match(sb.fail(0, { type: "attack", ship: sb.s.ships.at(-1)!.id, target: { kind: "ship", id: c } }), /storm/);
});

test("sinking your own last ship ends your turn", () => {
  const sb = new Sandbox();
  const a = sb.ship(0, "D2", { lives: 1 });
  const b = sb.ship(1, "D3");
  sb.dice(1, 6).act(0, { type: "attack", ship: a.id, target: { kind: "ship", id: b.id } });
  assert.equal(sb.s.turn.player, 1);
});

// ---------- bribes, threats, trades ----------
test("bribe: defender offers, attacker accepts, treaty blocks the attack", () => {
  const sb = new Sandbox();
  const a = sb.ship(0, "D2");
  const b = sb.ship(1, "D3");
  sb.hand(1, { gold: 2 });
  sb.act(0, { type: "attack", ship: a.id, target: { kind: "ship", id: b.id } });
  assert.deepEqual(actingPlayers(sb.s), [1]);
  sb.act(1, { type: "bribe", cards: h({ gold: 1 }) });
  sb.act(0, { type: "respond", answer: "reject" });
  sb.act(1, { type: "bribe", cards: h({ gold: 2 }) });
  sb.act(0, { type: "respond", answer: "accept" });
  assert.equal(sb.s.players[0].hand.gold, 2);
  assert.deepEqual(sb.s.turn.treaties, [1]);
  const c = sb.ship(0, "C4");
  void c;
  assert.match(sb.fail(0, { type: "attack", ship: a.id, target: { kind: "ship", id: b.id } }), /already|treaty/);
});

test("bribe window: fighting resolves the battle", () => {
  const sb = new Sandbox();
  const a = sb.ship(0, "D2");
  const b = sb.ship(1, "D3");
  sb.hand(1, { gold: 1 });
  sb.act(0, { type: "attack", ship: a.id, target: { kind: "ship", id: b.id } });
  sb.dice(6, 1).act(1, { type: "respond", answer: "reject" });
  assert.equal(b.lives, 2);
});

test("threat: paying forms a treaty", () => {
  const sb = new Sandbox();
  const a = sb.ship(0, "D2");
  const b = sb.ship(1, "D3");
  sb.hand(1, { rum: 2 });
  sb.act(0, { type: "threaten", ship: a.id, target: { kind: "ship", id: b.id }, demand: h({ rum: 2 }) });
  sb.act(1, { type: "respond", answer: "accept" });
  assert.equal(sb.s.players[0].hand.rum, 2);
  assert.match(sb.fail(0, { type: "attack", ship: a.id, target: { kind: "ship", id: b.id } }), /treaty/);
});

test("no threatening a target this ship already attacked this turn", () => {
  const sb = new Sandbox();
  const a = sb.ship(0, "D2");
  const b = sb.ship(1, "D3");
  const c = sb.ship(0, "C3");
  sb.dice(1, 6).act(0, { type: "attack", ship: a.id, target: { kind: "ship", id: b.id } });
  assert.match(sb.fail(0, { type: "threaten", ship: a.id, target: { kind: "ship", id: b.id }, demand: h({ gold: 1 }) }), /already attacked/);
  sb.hand(1, { gold: 1 });
  sb.act(0, { type: "threaten", ship: c.id, target: { kind: "ship", id: b.id }, demand: h({ gold: 1 }) }); // another ship still may
});

test("threat refused: the attack is still allowed", () => {
  const sb = new Sandbox();
  const a = sb.ship(0, "D2");
  const b = sb.ship(1, "D3");
  sb.hand(1, { rum: 2 });
  sb.act(0, { type: "threaten", ship: a.id, target: { kind: "ship", id: b.id }, demand: h({ gold: 2 }) });
  assert.match(sb.fail(1, { type: "respond", answer: "accept" }), /don't have/);
  sb.act(1, { type: "respond", answer: "reject" });
  sb.act(0, { type: "attack", ship: a.id, target: { kind: "ship", id: b.id } });
});

test("trade positions: ports, markets, adjacency", () => {
  const sb = new Sandbox(3).own("a", 1);
  const x = sb.ship(0, "C3"); // in P1's port
  assert.ok(canTrade(sb.s, 0, 1));
  assert.ok(!canTrade(sb.s, 0, 2));
  x.sq = at("G5"); // market port
  assert.ok(canTrade(sb.s, 0, 2));
  sb.storm("G6");
  assert.ok(!canTrade(sb.s, 0, 2)); // storm covers the market port
});

test("trade with counteroffer; completing it forms a treaty", () => {
  const sb = new Sandbox();
  sb.ship(0, "D2");
  sb.ship(1, "D3");
  sb.hand(0, { wood: 2 }).hand(1, { iron: 2 });
  sb.act(0, { type: "proposeTrade", to: 1, give: h({ wood: 1 }), get: h({ iron: 2 }) });
  sb.act(1, { type: "counter", give: h({ iron: 1 }), get: h({ wood: 1 }) });
  assert.deepEqual(actingPlayers(sb.s), [0]);
  sb.act(0, { type: "respond", answer: "accept" });
  assert.deepEqual(sb.s.players[0].hand, h({ wood: 1, iron: 1 }));
  assert.deepEqual(sb.s.players[1].hand, h({ wood: 1, iron: 1 }));
  assert.deepEqual(sb.s.turn.treaties, [1]);
});

test("table trade: everyone eligible answers; the proposer picks a deal", () => {
  const sb = new Sandbox(4);
  sb.ship(0, "G5"); // at a market: can trade with everyone
  sb.hand(0, { wood: 2 }).hand(1, { gold: 1 }).hand(2, { gold: 2 }).hand(3, { rum: 1 });
  sb.act(0, { type: "tableTrade", give: h({ wood: 1 }), get: h({ gold: 1 }) });
  assert.deepEqual(actingPlayers(sb.s).sort(), [1, 2, 3]);
  assert.match(sb.fail(0, { type: "pickTrade", with: 1 }), /hasn't agreed/);
  assert.match(sb.fail(3, { type: "respond", answer: "accept" }), /don't have/);
  sb.act(3, { type: "respond", answer: "reject" });
  sb.act(1, { type: "respond", answer: "accept" });
  sb.act(2, { type: "counter", give: h({ gold: 2 }), get: h({ wood: 2 }) });
  assert.match(sb.fail(2, { type: "respond", answer: "accept" }), /already answered/);
  assert.deepEqual(actingPlayers(sb.s), [0]);
  sb.act(0, { type: "pickTrade", with: 2 });
  assert.deepEqual(sb.s.players[0].hand, h({ gold: 2 }));
  assert.deepEqual(sb.s.players[2].hand, h({ wood: 2 }));
  assert.deepEqual(sb.s.turn.treaties, [2]);
  assert.equal(sb.s.pending, null);
});

test("table trade: only players in a trading position are asked; the proposer can pick early or withdraw", () => {
  const sb = new Sandbox(3).own("a", 1);
  sb.ship(0, "C3"); // in P1's port only
  sb.hand(0, { wood: 1 }).hand(1, { iron: 1 }).hand(2, { iron: 1 });
  sb.act(0, { type: "tableTrade", give: h({ wood: 1 }), get: h({ iron: 1 }) });
  assert.deepEqual(Object.keys((sb.s.pending as { answers: object }).answers), ["1"]);
  assert.match(sb.fail(2, { type: "respond", answer: "accept" }), /isn't open/);
  sb.act(0, { type: "cancel" });
  assert.equal(sb.s.pending, null);
});

test("card moves are recorded for trades and markets", () => {
  const sb = new Sandbox();
  const a = sb.ship(0, "H3");
  sb.hand(0, { wood: 2 });
  sb.act(0, { type: "merchant", ship: a.id, give: ["wood", "wood"], get: "gold" });
  const m = sb.s.log.at(-1)!.fx!.moves!;
  assert.deepEqual(m.map((x) => [x.from, x.to, x.cards]), [[{ seat: 0 }, { market: "m" }, ["wood", "wood"]], [{ market: "m" }, { seat: 0 }, ["gold"]]]);
});

test("nothing left to do: only once moves, builds, fights, trades and digs are used up", () => {
  const sb = new Sandbox();
  const a = sb.ship(0, "J10"); // open sea, nobody near
  sb.ship(1, "A1");
  assert.equal(nothingLeft(sb.view(0)), false); // hasn't rolled
  sb.roll(2);
  assert.equal(nothingLeft(sb.view(0)), false); // can still sail
  sb.sail(0, a, "J11", "J12");
  assert.equal(nothingLeft(sb.view(0)), true);
  sb.hand(0, { wood: 1, rum: 2 });
  assert.equal(nothingLeft(sb.view(0)), false); // can buy a mast
});

test("market: 2 cards for 1 of your choice", () => {
  const sb = new Sandbox();
  const a = sb.ship(0, "H3");
  sb.hand(0, { wood: 2 });
  sb.act(0, { type: "merchant", ship: a.id, give: ["wood", "wood"], get: "gold" });
  assert.deepEqual(sb.s.players[0].hand, h({ gold: 1 }));
});

// ---------- scoring, income ----------
test("stashing 5 gold gives an Infamy card; reaching the target wins at once", () => {
  const sb = new Sandbox(2, { winTarget: 5 });
  sb.own("a", 0).own("b", 0).own("c", 0);
  sb.ship(0, "D1");
  sb.hand(0, { gold: 5 });
  assert.equal(scoreOf(sb.s, 0), 4);
  sb.act(0, { type: "stash" });
  assert.equal(sb.s.phase, "over");
  assert.equal(sb.s.winner, 0);
});

test("income: one card per island, none from an island whose ports are all in the storm", () => {
  const sb = new Sandbox();
  sb.own("b", 1).own("g", 1).storm("C8");
  sb.ship(0, "D1");
  sb.ship(1, "J10");
  sb.roll(2).act(0, { type: "endTurn" });
  const hand = sb.s.players[1].hand;
  assert.equal(hand.wood + hand.iron + hand.rum + hand.gold, 1);
});

// ---------- shipless ----------
test("shipless captain: doubles give a ship in your port", () => {
  const sb = new Sandbox().own("p", 1);
  sb.ship(0, "D1");
  sb.roll(2).act(0, { type: "endTurn" });
  assert.ok(sb.s.turn.shipless);
  assert.match(sb.fail(1, { type: "roll" }), /Roll for a ship/);
  sb.dice(4, 4).act(1, { type: "rollForShip" });
  assert.equal(sb.s.ships.filter((x) => x.owner === 1)[0].sq, at("F2"));
  sb.roll(3, 1);
});

test("shipless captain: no doubles, buy a ship with 5 gold; with nothing, take a free resource", () => {
  const sb = new Sandbox();
  sb.ship(0, "D1");
  sb.roll(2).act(0, { type: "endTurn" });
  assert.equal(sb.s.pending?.kind, "freeResource");
  sb.act(1, { type: "freeResource", res: "gold" });
  sb.s.players[1].hand.gold = 5;
  sb.dice(1, 2).act(1, { type: "rollForShip" });
  sb.act(1, { type: "acquireShip", method: "gold" });
  assert.equal(sb.s.ships.filter((x) => x.owner === 1).length, 1);
  assert.match(sb.fail(1, { type: "acquireShip", method: "gold" }), /can't/);
});

// ---------- treasure ----------
test("dig: on the site, or next to it on land (not through a barrier)", () => {
  const sb = new Sandbox(2, { mapId: "test-barriers" });
  const a = sb.ship(0, "D4");
  sb.s.digs = [at("D5"), at("C6")];
  sb.deck("coins", "coins");
  sb.act(0, { type: "dig", ship: a.id, site: 0 });
  assert.equal(sb.s.players[0].hand.gold, 1);
  const b = sb.ship(0, "C5");
  assert.match(sb.fail(0, { type: "dig", ship: b.id, site: 1 }), /dig site/);
});

test("a dig site that moves under your own ship is dug again", () => {
  const sb = new Sandbox();
  const a = sb.ship(0, "D4");
  sb.s.digs = [at("D4")];
  sb.deck("coins", "doubloons");
  // The compass is the seeded RNG: find a seed whose next square is D4.
  for (let seed = 0; ; seed++) {
    if (Math.floor(nextRandom({ rng: seed }) * 216) === at("D4")) { sb.s.rng = seed; break; }
  }
  sb.act(0, { type: "dig", ship: a.id, site: 0 });
  assert.equal(sb.s.players[0].hand.gold, 3);
  assert.match(sb.text(), /right under/);
});

test("Double or Nothing: ties go to you", () => {
  const sb = new Sandbox();
  const a = sb.ship(0, "D4");
  sb.s.digs = [at("D5")];
  sb.hand(0, { gold: 1 }).hand(1, { gold: 4 }).deck("double");
  sb.act(0, { type: "dig", ship: a.id, site: 0 });
  sb.dice(3, 3).act(0, { type: "treasure", choice: { player: 1 } });
  assert.equal(sb.s.players[0].hand.gold, 5);
  assert.equal(sb.s.players[1].hand.gold, 0);
});

test("Double or Nothing: losing hands over all your gold", () => {
  const sb = new Sandbox();
  const a = sb.ship(0, "D4");
  sb.s.digs = [at("D5")];
  sb.hand(0, { gold: 3 }).deck("double");
  sb.act(0, { type: "dig", ship: a.id, site: 0 });
  sb.dice(2, 5).act(0, { type: "treasure", choice: { player: 1 } });
  assert.equal(sb.s.players[1].hand.gold, 3);
});

test("Tax Collector: no gold means a life; with gold you may pay", () => {
  const sb = new Sandbox();
  const a = sb.ship(0, "D4");
  sb.s.digs = [at("D5"), at("D5")];
  sb.deck("tax", "tax");
  sb.act(0, { type: "dig", ship: a.id, site: 0 });
  assert.equal(a.lives, 2);
  sb.hand(0, { gold: 3 });
  sb.act(0, { type: "dig", ship: a.id, site: 1 });
  sb.act(0, { type: "treasure", choice: { option: "gold" } });
  assert.equal(sb.s.players[0].hand.gold, 0);
  assert.equal(a.lives, 2);
});

test("Devil's Bargain: 4 gold and a life", () => {
  const sb = new Sandbox();
  const a = sb.ship(0, "D4");
  sb.s.digs = [at("D5")];
  sb.deck("bargain");
  sb.act(0, { type: "dig", ship: a.id, site: 0 });
  assert.equal(sb.s.players[0].hand.gold, 4);
  assert.equal(a.lives, 2);
});

test("Harbor Embargo takes all of one resource from everyone but treaty partners", () => {
  const sb = new Sandbox(3);
  const a = sb.ship(0, "D4");
  sb.s.digs = [at("D5")];
  sb.hand(1, { rum: 3, wood: 1 }).hand(2, { rum: 2 }).deck("embargo");
  sb.s.turn.treaties = [2];
  sb.act(0, { type: "dig", ship: a.id, site: 0 });
  sb.act(0, { type: "treasure", choice: { res: ["rum"] } });
  assert.equal(sb.s.players[0].hand.rum, 3);
  assert.equal(sb.s.players[2].hand.rum, 2);
});

test("Lifeline Heist: enemy loses a life, you gain one; no Infamy if it sinks", () => {
  const sb = new Sandbox();
  const a = sb.ship(0, "D4", { lives: 2 });
  const b = sb.ship(1, "J10", { lives: 1 });
  sb.ship(1, "J12");
  sb.s.digs = [at("D5")];
  sb.deck("heist");
  sb.act(0, { type: "dig", ship: a.id, site: 0 });
  sb.act(0, { type: "treasure", choice: { ship: b.id } });
  assert.equal(a.lives, 3);
  assert.ok(!sb.alive(b));
  assert.equal(sb.s.players[0].infamyCards, 0);
});

test("Forged Deed swaps island ownership (or can be skipped)", () => {
  const sb = new Sandbox();
  const a = sb.ship(0, "D4");
  sb.own("a", 0).own("k", 1);
  sb.s.digs = [at("D5"), at("D5")];
  sb.deck("deed", "deed");
  sb.act(0, { type: "dig", ship: a.id, site: 0 });
  sb.act(0, { type: "treasure", choice: { skip: true } });
  assert.equal(sb.s.owners.a, 0);
  sb.act(0, { type: "dig", ship: a.id, site: 1 });
  sb.act(0, { type: "treasure", choice: { island: "a", island2: "k" } });
  assert.equal(sb.s.owners.a, 1);
  assert.equal(sb.s.owners.k, 0);
});

test("Siren's Song moves an enemy ship into the storm", () => {
  const sb = new Sandbox().storm("I3");
  const a = sb.ship(0, "D4");
  const b = sb.ship(1, "J10");
  sb.s.digs = [at("D5")];
  sb.deck("siren");
  sb.act(0, { type: "dig", ship: a.id, site: 0 });
  assert.match(sb.fail(0, { type: "treasure", choice: { ship: b.id, sq: at("A1") } }), /storm/);
  sb.act(0, { type: "treasure", choice: { ship: b.id, sq: at("I2") } });
  assert.equal(sb.where(b), "I2");
});

test("Kraken ends the turn", () => {
  const sb = new Sandbox();
  const a = sb.ship(0, "D4");
  sb.ship(1, "J10");
  sb.s.digs = [at("D5")];
  sb.deck("kraken");
  sb.act(0, { type: "dig", ship: a.id, site: 0 });
  assert.equal(sb.s.turn.player, 1);
});

// ---------- hidden information ----------
test("views hide other hands and the treasure deck", () => {
  const sb = new Sandbox();
  sb.hand(0, { gold: 2 }).hand(1, { wood: 3 });
  const v = sb.view(0);
  assert.equal(v.players[1].hand, null);
  assert.equal(v.players[1].cards, 3);
  assert.deepEqual(v.players[0].hand, h({ gold: 2 }));
  const json = JSON.stringify(v);
  assert.ok(!json.includes('"deck"') && !json.includes('"rng"') && !json.includes('"script"'));
});

test("private log lines only reach their players", () => {
  const sb = new Sandbox(3);
  const a = sb.ship(0, "D4");
  sb.s.digs = [at("D5")];
  sb.hand(1, { iron: 1 }).deck("pickpocket");
  sb.act(0, { type: "dig", ship: a.id, site: 0 });
  sb.act(0, { type: "treasure", choice: { player: 1 } });
  assert.ok(viewFor(sb.s, 0).log.some((e) => e.text === "It's iron."));
  assert.ok(viewFor(sb.s, 1).log.some((e) => e.text === "It's iron."));
  assert.ok(!viewFor(sb.s, 2).log.some((e) => e.text === "It's iron."));
  // The steal animation shows the card face up only to the two players involved.
  const steal = (seat: number) => viewFor(sb.s, seat).log.find((e) => e.fx?.moves)!.fx!.moves![0];
  assert.deepEqual(steal(0).cards, ["iron"]);
  assert.deepEqual(steal(1).cards, ["iron"]);
  assert.equal(steal(2).cards, null);
  assert.equal(steal(2).n, 1);
  assert.ok(!JSON.stringify(viewFor(sb.s, 2)).includes('"secret"'));
  void label;
});

let failed = 0;
for (const [name, fn] of tests) {
  try { fn(); console.log(`  ok  ${name}`); }
  catch (e) { failed++; console.log(`FAIL  ${name}\n      ${(e as Error).message.split("\n").join("\n      ")}`); }
}
console.log(`${tests.length - failed}/${tests.length} passed`);
process.exit(failed ? 1 : 0);
