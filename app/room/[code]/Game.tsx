"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import { emitAck, getSocket } from "../../../src/client/socket";
import { label, neighbors, isSea, type Sq } from "../../../src/game/board";
import {
  boardFor, rulesFor, buildSpots, canDig, canTrade, attackProblem, portIsland, shipAt, inStorm, shipsOf, islandsOf,
  hasCards, handTotal, fmtHand, targetName, winChance, pendingResponder, pendingActors,
} from "../../../src/game/engine";
import { reachable, movesLeft, actorsOf, nothingLeft } from "../../../src/game/helpers";
import { TREASURE_BY_ID } from "../../../src/game/treasure";
import { RESOURCES, emptyHand, type Action, type GameView, type Hand, type Res, type Ship, type Target } from "../../../src/game/types";
import type { RoomUpdate } from "../../../src/server/protocol";
import Board, { ShipArt, type Mark } from "./Board";
import { Die, ResCard, ResIcon, UpIcon } from "./Icons";
import { Feed, Spotlight } from "./Overlay";
import { usePlayback } from "./playback";
import { FlyLayer, InfamyCard, useFlights } from "./Flights";

type Editor =
  | { kind: "trade"; to: number }
  | { kind: "table" }
  | { kind: "counter" }
  | { kind: "threat"; ship: number; target: Target }
  | { kind: "bribe" };

/** True while a CSS media query matches. */
function useMedia(query: string): boolean {
  const [on, setOn] = useState(false);
  useEffect(() => {
    const m = window.matchMedia(query);
    const f = () => setOn(m.matches);
    f();
    m.addEventListener("change", f);
    return () => m.removeEventListener("change", f);
  }, [query]);
  return on;
}

/**
 * Picks which view to show. With several players on this device (pass-and-play), private info is shown only to
 * the local player the game is waiting on, after the device has been handed to them.
 */
export default function Game({ update }: { update: RoomUpdate }) {
  const pub = update.game!;
  const local = update.local;
  // The local player the game waits on. A table trade's proposer can pick a deal any time, so once no other local
  // player still has to answer, the device goes back to them to watch the answers come in.
  const tableFrom = pub.pending?.kind === "tableTrade" ? pub.pending.from : null;
  const actor = local
    ? actorsOf(pub).find((p) => local.seats.includes(p)) ?? (tableFrom !== null && local.seats.includes(tableFrom) ? tableFrom : null)
    : null;
  // Who has the device right now. It stays with them while other devices or AIs play, so answering their trade
  // doesn't ask to pass the device to the person already holding it.
  const [holder, setHolder] = useState<number | null>(null);
  // While the holder waits on others during their own turn (e.g. AIs answering their trade), keep their view up.
  const ownTurnWait = !!local && actor === null && holder !== null && pub.phase === "play" && pub.turn.player === holder;
  const v = local && ((actor !== null && holder === actor) || ownTurnWait) ? local.views[holder!] : pub;
  const handoff = local && actor !== null && holder !== actor ? { seat: actor, ok: () => setHolder(actor) } : null;
  return <Table update={update} v={v} handoff={handoff} />;
}

function Table({ update, v, handoff }: { update: RoomUpdate; v: GameView; handoff: { seat: number; ok: () => void } | null }) {
  const me = v.you;
  const spectator = me < 0;
  const board = boardFor(v.mapId);
  const R = rulesFor(v);
  const [sel, setSel] = useState<number | null>(null);
  const [placing, setPlacing] = useState(false);
  /** A ship being looked at (any owner): read-only details. */
  const [inspect, setInspect] = useState<number | null>(null);
  const [error, setError] = useState("");
  const [toll, setToll] = useState<{ ship: number; path: Sq[]; need: number } | null>(null);
  const [editor, setEditor] = useState<Editor | null>(null);
  const [market, setMarket] = useState<number | null>(null);
  const [sirenShip, setSirenShip] = useState<number | null>(null);
  const [deed, setDeed] = useState<{ mine?: string; theirs?: string }>({});
  const [now, setNow] = useState(Date.now());
  const pb = usePlayback(v);
  // Portrait phones get the map transposed (12 squares across instead of 18), so squares are bigger.
  const tall = useMedia("(max-width: 700px) and (orientation: portrait)");
  const d = pb.display;
  const { flights, land } = useFlights(v, pb.current);
  // Dialogs belong to the moment they were opened in; anything happening in the game closes them.
  // (A table trade stays the same moment while other players answer it.)
  const ctx = v.pending?.kind === "tableTrade"
    ? `${v.turnCount}|table|${v.pending.started}|${v.pending.answers[me]?.answer ?? ""}`
    : `${v.turnCount}|${v.pending?.kind ?? ""}|${v.log.length}`;
  const [openCtx, setOpenCtx] = useState(ctx);
  useEffect(() => {
    if (ctx === openCtx) return;
    setOpenCtx(ctx);
    setEditor(null);
    setToll(null);
    setMarket(null);
  }, [ctx, openCtx]);
  useEffect(() => { if (v.pending?.kind !== "treasure") { setSirenShip(null); setDeed({}); } }, [v.pending?.kind]);
  const endAt = useMemo(() => (update.deadline != null ? Date.now() + update.deadline : null), [update.rev, update.deadline]);
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(t);
  }, []);
  const secs = endAt ? Math.max(0, Math.ceil((endAt - now) / 1000)) : null;

  // Log freshness: entries that arrived with this update get highlighted.
  const seen = useRef(v.log.length);
  const [freshFrom, setFreshFrom] = useState(v.log.length);
  useEffect(() => {
    setFreshFrom(seen.current);
    seen.current = v.log.length;
  }, [v.log.length]);
  const logRef = useRef<HTMLDivElement>(null);
  useEffect(() => { logRef.current?.scrollTo({ top: logRef.current.scrollHeight }); }, [v.log.length]);

  const phone = useMedia("(max-width: 700px)");
  /** On phones the controls sit below the map: bring the map back into view to watch what happens. */
  const showBoard = () => {
    if (!phone) return;
    document.querySelector(".board-col")?.scrollIntoView({ behavior: "smooth", block: "start" });
  };
  const send = async (a: Action) => {
    const res = await emitAck("game:action", { action: a, seat: me >= 0 ? me : undefined });
    setError(res.error ?? "");
    if (!res.error && !["build", "stash", "cancel", "sail", "placeShip"].includes(a.type)) showBoard();
    return !res.error;
  };

  const pend = v.pending;
  const responder = pend ? pendingResponder(pend) : null;
  // Does a pending choice need something from me? (The proposer of a table trade may pick at any time.)
  const asksMe = !!pend && (pendingActors(pend).includes(me) || (pend.kind === "tableTrade" && pend.from === me));
  const liveTurn = v.phase === "play" && v.turn.player === me && !pend;
  // Wait for the event playback to finish before taking input.
  const myTurn = liveTurn && pb.settled;
  const liveHand = v.players[me]?.hand ?? emptyHand();
  const hand = liveHand;
  const shownHand = { ...liveHand };
  for (const e of v.log) if (e.fx?.drawn && e.who === me && e.n > pb.shown + 1) for (const r of e.fx.drawn) shownHand[r]--;
  // Card moves not played back yet are undone, so cards appear (and leave) as they animate.
  for (const e of v.log) {
    if (e.n <= pb.shown || !e.fx?.moves) continue;
    for (const m of e.fx.moves) for (const r of m.cards ?? []) {
      if ("seat" in m.to && m.to.seat === me) shownHand[r]--;
      if ("seat" in m.from && m.from.seat === me) shownHand[r]++;
    }
  }
  for (const f of flights) if (f.kind === "res" && f.res && f.toSeat === me) shownHand[f.res]--;
  for (const r of RESOURCES) shownHand[r] = Math.max(0, shownHand[r]);
  const inAir = (seat: number, kind: "cards" | "infamy") => flights.filter((f) => f.toSeat === seat && (kind === "infamy") === (f.kind === "infamy")).length;
  const myShips = spectator ? [] : shipsOf(v, me);
  const ship = myShips.find((s) => s.id === sel) ?? null;
  useEffect(() => { if (sel !== null && !v.ships.some((s) => s.id === sel && s.owner === me)) setSel(null); }, [v.ships, sel, me]);
  useEffect(() => { if (!liveTurn) { setPlacing(false); setMarket(null); } }, [liveTurn]);
  const inspected = inspect !== null ? d.ships.find((x) => x.id === inspect) ?? null : null;
  useEffect(() => { if (inspect !== null && !v.ships.some((x) => x.id === inspect)) setInspect(null); }, [v.ships, inspect]);
  // On your turn, your own ships use the full ship panel; close any read-only view of one.
  const ownInspected = !!inspected && inspected.owner === me && liveTurn;
  useEffect(() => { if (ownInspected) setInspect(null); }, [ownInspected]);
  const reach = useMemo(() => (myTurn && ship ? reachable(v, ship) : new Map()), [v, ship, myTurn]);

  // Treasure choices that need a square.
  const tre = pend?.kind === "treasure" && pend.player === me ? pend : null;
  const treDef = tre ? TREASURE_BY_ID[tre.card] : null;
  const squareChoice = treDef?.choice === "sea" || treDef?.choice === "stormCenter" || (treDef?.choice === "siren" && sirenShip !== null) ? treDef.choice : null;
  const freeSea = (q: Sq) => isSea(board, q) && !shipAt(v, q);

  const marks = new Map<Sq, Mark>();
  const glowIslands = new Set<string>();
  const glowShips = new Set<number>();
  if (v.phase === "pick" && v.pick.order[v.pick.idx] === me)
    for (const i of Object.values(board.islands)) if (i.kind === "resource" && i.skulls === 1 && v.owners[i.key] === null) glowIslands.add(i.key);
  const deedActive = treDef?.choice === "deed";
  const deedMine = deedActive ? islandsOf(v, me) : [];
  const deedTheirs = deedActive ? Object.keys(v.owners).filter((k) => { const o = v.owners[k]; return o !== null && o !== me && !v.turn.treaties.includes(o); }) : [];
  const pickedIslands = new Set([deed.mine, deed.theirs].filter((k): k is string => !!k));
  if (deedActive) for (const k of [...deedMine, ...deedTheirs]) if (!pickedIslands.has(k)) glowIslands.add(k);
  if (placing && myTurn) for (const q of buildSpots(v, me)) marks.set(q, "place");
  if (pend?.kind === "placeShip" && pend.player === me) for (const q of pend.options) marks.set(q, "place");
  if (squareChoice === "sea") board.kind.forEach((_, q) => freeSea(q) && marks.set(q, "pick"));
  if (squareChoice === "siren") board.kind.forEach((_, q) => inStorm(v.storm, q) && freeSea(q) && marks.set(q, "storm"));
  if (ship && myTurn && !placing) {
    for (const [q] of reach) marks.set(q, "move");
    for (const o of v.ships) if (o.owner !== me && !attackProblem(v, me, ship.id, { kind: "ship", id: o.id })) glowShips.add(o.id);
  }

  async function onCell(q: Sq) {
    setError("");
    // Looking at ships works any time: enemies always, your own when you can't act with them right now.
    const tapped = d.ships.find((x) => x.sq === q);
    // (On your turn your own ships are always commanded, never just inspected, even mid-playback.)
    const canCommand = tapped && tapped.owner === me && liveTurn && !placing && !(tre && squareChoice);
    if (tapped && !canCommand && v.phase === "play" && !(pend?.kind === "placeShip" && pend.player === me) && !(tre && squareChoice)) {
      setInspect(inspect === tapped.id ? null : tapped.id);
      return;
    }
    if (!pb.settled) return;
    if (v.phase === "pick") {
      const key = board.islandAt[q];
      if (key && glowIslands.has(key)) await send({ type: "pickIsland", island: key });
      return;
    }
    if (pend?.kind === "placeShip" && pend.player === me) {
      if (pend.options.includes(q)) await send({ type: "placeShip", at: q });
      return;
    }
    if (deedActive) {
      const key = board.islandAt[q];
      if (key && deedMine.includes(key)) setDeed({ ...deed, mine: key });
      else if (key && deedTheirs.includes(key)) setDeed({ ...deed, theirs: key });
      return;
    }
    if (tre && squareChoice) {
      if (squareChoice === "siren") { if (marks.get(q)) await send({ type: "treasure", choice: { ship: sirenShip!, sq: q } }); }
      else if (squareChoice === "stormCenter" || marks.get(q)) await send({ type: "treasure", choice: { sq: q } });
      return;
    }
    if (!myTurn) return;
    if (placing) {
      if (marks.get(q) === "place" && (await send({ type: "build", item: "ship", at: q }))) setPlacing(false);
      return;
    }
    const here = shipAt(v, q);
    if (here && here.owner === me) { setInspect(null); return setSel(here.id === sel ? null : here.id); }
    if (ship && reach.has(q)) {
      const r = reach.get(q)!;
      if (r.crossings > 0) setToll({ ship: ship.id, path: r.path, need: r.crossings * 2 });
      else await send({ type: "sail", ship: ship.id, path: r.path });
      return;
    }
    if (!here) { setSel(null); setInspect(null); }
  }

  const lastDice = [...v.log].reverse().find((e) => e.dice && e.n <= pb.shown);
  const turnP = v.players[v.turn.player];

  return (
    <main className="game">
      <div className="topbar">
        <span className="logo small">Brine <span>Barons</span></span>
        <span className="muted">First to {v.settings.winTarget} Infamy · Room {update.lobby.code}</span>
        <span className="spacer" />
        <HostControls update={update} />
      </div>
      <div className="players">
        {v.players.map((p, i) => (
          <div key={i} data-seat={i} className={`pchip ${v.phase === "play" && d.turn === i ? "turn" : ""}`} style={{ borderColor: p.color }}>
            <span className="dot" style={{ background: p.color }} />
            <b>{p.name}{i === me ? " (you)" : ""}</b>
            {update.autoSeats.includes(i) && <span className="tag">AI stand-in</span>}
            <span className="pts" title="Infamy">{d.players[i].score}<small>/{v.settings.winTarget}</small></span>
            <span className="stats">
              <span title="Ships">⛵ {shipsOf(d, i).length}</span>
              <span title="Islands">🏝️ {islandsOf(d, i).length}</span>
              <span title="Infamy cards" className="infamy-count"><InfamyCard small /> {Math.max(0, d.players[i].infamyCards - inAir(i, "infamy"))}</span>
              <span title="Resource cards in hand" className="cardback">{Math.max(0, d.players[i].cards - inAir(i, "cards"))}</span>
              {v.phase === "play" && v.turn.player !== i && v.turn.treaties.includes(i) && <span title="Treaty with the active captain">🤝</span>}
            </span>
          </div>
        ))}
      </div>
      <div className="layout">
        <div className="board-col">
          {pb.settled ? (
            <Prompt v={v} me={me} secs={update.deadlineSeat != null ? secs : null} placing={placing} squareChoice={squareChoice} ship={ship} />
          ) : (
            <div className="prompt playing"><span>⛵ {d.turn === me ? "Your" : `${v.players[d.turn]?.name}'s`} turn…</span><button className="small" onClick={pb.skip}>Skip ⏩</button></div>
          )}
          {error && <div className="error">{error}</div>}
          {deedActive && pb.settled && <DeedBar v={v} deed={deed} send={send} />}
          <div className="board-wrap">
            <Board v={v} d={d} selected={inspect ?? (pb.settled ? sel : null)} marks={pb.settled ? marks : new Map()} glowIslands={pb.settled ? glowIslands : undefined} pickedIslands={pickedIslands}
              glowShips={pb.settled ? glowShips : undefined} current={pb.current} sailing={pb.sailing} onCell={onCell} transposed={tall} />
            <Spotlight v={v} e={pb.current} />
            {v.phase === "play" && <Feed v={v} shown={pb.shown} idle={pb.settled} />}
          </div>
        </div>
        <div className="side">
          {!spectator && v.phase === "play" && (
            <div className="panel">
              <h3>Your hand</h3>
              <div className="hand">
                {RESOURCES.map((r) => <ResCard key={r} r={r} n={shownHand[r]} />)}
              </div>
              <div className="buy-tiles" inert={!myTurn}>
                <BuyTile
                  title="Stash loot" sub={`${R.stashGold} gold → 1 Infamy card`} cost={{ gold: R.stashGold }} hand={hand}
                  art={<InfamyCard />} ready={myTurn && hand.gold >= R.stashGold}
                  onClick={() => send({ type: "stash" })} />
                <BuyTile
                  title={placing ? "Place your ship" : "Build a ship"}
                  sub={placing ? "Click a glowing square · tap to cancel" : myShips.length >= R.maxShips ? `Fleet full (${R.maxShips}/${R.maxShips})` : `Fleet ${myShips.length}/${R.maxShips}`}
                  cost={R.costs.ship} hand={hand} active={placing}
                  art={<svg viewBox="-24 -26 48 48" className="tile-ship"><ShipArt color={v.players[me].color} lives={3} cannons={0} masts={0} /></svg>}
                  ready={myTurn && (!v.turn.shipless || v.turn.shipless.acquired) && hasCards(hand, R.costs.ship) && myShips.length < R.maxShips}
                  onClick={() => { if (!placing) showBoard(); setPlacing(!placing); }} />
              </div>
            </div>
          )}
          {inspected && !ownInspected && <ShipPanel v={v} ship={inspected} hand={hand} send={send} readOnly onClose={() => setInspect(null)} openThreat={() => {}} openMarket={() => {}} />}
          {/* Turn panels stay up during the short playback after each action (no flicker); they take input once it's done. */}
          <div className="col" style={{ gap: 10 }} inert={!myTurn}>
            {liveTurn && <TurnPanel v={v} send={send} hand={hand} />}
            {liveTurn && ship && (
              <ShipPanel v={v} ship={ship} hand={hand} send={send} openThreat={(t) => setEditor({ kind: "threat", ship: ship.id, target: t })} openMarket={() => setMarket(ship.id)} />
            )}
            {liveTurn && !ship && myShips.length > 0 && <div className="panel muted">Click one of your ships to sail, fight, dig or upgrade it.</div>}
            {liveTurn && <TradePanel v={v} open={(to) => setEditor(to === "table" ? { kind: "table" } : { kind: "trade", to })} />}
          </div>
          <div className="panel">
            <h3>What happened {lastDice?.dice && <span className="dice">{lastDice.dice.map((n, i) => <Die key={i} n={n} size={20} />)}</span>}</h3>
            <div className="log" ref={logRef}>
              {v.log.filter((e) => e.n <= pb.shown).map((e) => (
                <div key={e.n} className={`e ${e.kind ?? ""} ${e.n >= freshFrom ? "fresh" : ""}`} style={{ borderLeftColor: e.who !== undefined ? v.players[e.who].color : "transparent" }}>
                  {e.text}
                </div>
              ))}
            </div>
          </div>
          {v.phase === "play" && <p className="muted" style={{ fontSize: 12, margin: 0 }}>Turn {v.turnCount} · {turnP.name} · treasure deck {v.deckCount}</p>}
        </div>
      </div>

      {toll && (
        <PickCards title="Storm toll" text={`Crossing the storm's edge costs ${toll.need} cards. Pick which to pay.`} hand={hand} n={toll.need}
          onCancel={() => setToll(null)}
          onPick={async (cards) => { if (await send({ type: "sail", ship: toll.ship, path: toll.path, toll: cards })) setToll(null); }} />
      )}
      {market !== null && (
        <MarketModal hand={hand} onCancel={() => setMarket(null)} onSwap={async (give, get) => { if (await send({ type: "merchant", ship: market, give, get })) setMarket(null); }} />
      )}
      {editor && (
        <OfferEditor v={v} editor={editor} hand={hand} secs={editor.kind === "bribe" || editor.kind === "counter" ? secs : null} onCancel={() => setEditor(null)}
          onSend={async (give, get) => {
            const a: Action = editor.kind === "trade" ? { type: "proposeTrade", to: editor.to, give, get }
              : editor.kind === "table" ? { type: "tableTrade", give, get }
              : editor.kind === "counter" ? { type: "counter", give, get }
              : editor.kind === "threat" ? { type: "threaten", ship: editor.ship, target: editor.target, demand: get }
              : { type: "bribe", cards: give };
            if (await send(a)) setEditor(null);
          }} />
      )}
      {pend && asksMe && !editor && (pb.settled || pend.kind === "tableTrade") && (
        <PendingModal v={v} send={send} secs={secs} openCounter={() => setEditor({ kind: "counter" })} openBribe={() => setEditor({ kind: "bribe" })}
          sirenShip={sirenShip} setSirenShip={setSirenShip} />
      )}
      {v.phase === "over" && <GameOver v={v} update={update} />}
      {/* Turn handoffs wait for the events to finish; negotiation handoffs (answering a trade, threat or bribe) come at once. */}
      {handoff && v.phase !== "over" && (pb.settled || ["trade", "tableTrade", "threat", "bribeWindow", "bribeOffer"].includes(v.pending?.kind ?? "")) && (
        <div className="modal-back handoff-back">
          <div className="modal handoff" style={{ borderColor: v.players[handoff.seat].color }}>
            <h2>🔁 Pass the device</h2>
            <p>Hand it to <b style={{ color: v.players[handoff.seat].color }}>{v.players[handoff.seat].name}</b>. Everyone else, no peeking at their cards!</p>
            <button className="primary big" onClick={handoff.ok}>I'm {v.players[handoff.seat].name}: show my turn</button>
          </div>
        </div>
      )}
      <FlyLayer flights={flights} land={land} />
    </main>
  );
}

const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;
const fmtCost = (c: Partial<Hand>) => fmtHand(c);
/** Cost chips; with a hand, resources you're short of are marked. */
function Cost({ c, hand }: { c: Partial<Hand>; hand?: Hand }) {
  return (
    <span className="cost-items">
      {RESOURCES.filter((r) => c[r]).map((r) => <span key={r} className={hand && hand[r] < (c[r] ?? 0) ? "short" : ""}>{c[r]}<ResIcon r={r} size={15} /></span>)}
    </span>
  );
}

function Prompt({ v, me, secs, placing, squareChoice, ship }: { v: GameView; me: number; secs: number | null; placing: boolean; squareChoice: string | null; ship: Ship | null }) {
  const p = v.pending;
  const name = (i: number) => (i === me ? "You" : v.players[i].name);
  let text = "";
  if (v.phase === "pick") {
    const who = v.pick.order[v.pick.idx];
    text = who === me ? "Pick your starting island: click a glowing one-skull island." : `${v.players[who].name} is choosing a starting island…`;
  } else if (v.phase === "over") {
    text = `${v.players[v.winner!].name} wins!`;
  } else if (p) {
    const r = pendingResponder(p);
    switch (p.kind) {
      case "tableTrade":
        text = p.from === me ? "Pick a deal from the table, or withdraw your offer."
          : p.answers[me]?.answer === "waiting" ? `${v.players[p.from].name} offers the table a trade.`
          : `Waiting for ${v.players[p.from].name}'s table trade…`;
        break;
      case "trade": text = r === me ? "A trade offer awaits your answer." : `Waiting for ${v.players[r].name} to answer the trade…`; break;
      case "threat": text = r === me ? "You've been threatened!" : `Waiting for ${v.players[r].name} to answer the threat…`; break;
      case "bribeWindow": text = r === me ? "You're under attack! Offer a bribe or fight." : `${v.players[r].name} may offer a bribe…`; break;
      case "bribeOffer": text = r === me ? "A bribe is on the table." : `${v.players[r].name} is weighing the bribe…`; break;
      case "treasure": text = r === me && TREASURE_BY_ID[p.card].choice === "deed" ? "Forged Deed: click one of your islands, then the enemy island you want." : r === me ? (squareChoice ? (squareChoice === "stormCenter" ? "Click the square for the storm's new center." : "Click a highlighted square.") : "Choose for your treasure card.") : `${v.players[r].name} is resolving a treasure card…`; break;
      case "freeResource": text = r === me ? "Take a free resource." : `${v.players[r].name} takes a free resource…`; break;
      case "placeShip": text = r === me ? "Click a highlighted port for your new ship." : `${v.players[r].name} is placing a ship…`; break;
    }
  } else if (v.turn.player === me) {
    const T = v.turn;
    if (T.shipless && !T.shipless.acquired) text = T.shipless.rolled ? "No doubles. Get a ship another way, or end your turn." : "You have no ship. Roll two dice: doubles bring a new ship.";
    else if (placing) text = "Click a highlighted square to place your new ship.";
    else if (T.rolled === null) text = "Build first if you like, then roll the sailing die.";
    else if (ship) text = `Moves left for this ship: ${movesLeft(v, ship)}. Click a green square to sail.`;
    else text = "Your turn: select a ship, or end your turn.";
  } else {
    text = `${name(v.turn.player)} is taking their turn…`;
  }
  return (
    <div className="prompt">
      <span>{text}</span>
      {secs !== null && <Timer secs={secs} />}
    </div>
  );
}

/** Countdown; in the last 5 seconds it turns red and beats like a heart. */
function Timer({ secs }: { secs: number }) {
  return <span key={secs <= 5 ? secs : "calm"} className={`timer ${secs <= 5 ? "urgent" : ""}`}>⏳ {secs}s</span>;
}

/** A big tappable purchase tile (stash loot, build a ship). */
function BuyTile({ title, sub, cost, hand, art, ready, active, onClick }: {
  title: string; sub: string; cost: Partial<Hand>; hand: Hand; art: React.ReactNode; ready: boolean; active?: boolean; onClick: () => void;
}) {
  return (
    <button type="button" className={`buy-tile ${ready ? "ready" : ""} ${active ? "active" : ""}`} disabled={!ready && !active} onClick={onClick}>
      <span className="tile-art">{art}</span>
      <span className="tile-text"><b>{title}</b><small>{sub}</small></span>
      {!active && <span className="tile-cost"><Cost c={cost} hand={hand} /></span>}
    </button>
  );
}

function TurnPanel({ v, send, hand }: { v: GameView; send: (a: Action) => Promise<boolean>; hand: Hand }) {
  const T = v.turn;
  const R = rulesFor(v);
  const me = v.you;
  const P = v.players[me];
  const [disown, setDisown] = useState("");
  if (T.shipless && !T.shipless.acquired) {
    const mine = islandsOf(v, me);
    return (
      <div className="panel">
        <h3>Captain without a ship</h3>
        {!T.shipless.rolled ? (
          <button className="primary" onClick={() => send({ type: "rollForShip" })}>🎲🎲 Roll for a ship</button>
        ) : (
          <div className="col">
            <button disabled={!hasCards(hand, R.costs.ship)} onClick={() => send({ type: "acquireShip", method: "build" })}>Build one ({fmtCost(R.costs.ship)})</button>
            <button disabled={hand.gold < R.shiplessGold} onClick={() => send({ type: "acquireShip", method: "gold" })}>Pay {R.shiplessGold} gold</button>
            <button disabled={P.infamyCards < 1} onClick={() => send({ type: "acquireShip", method: "infamy" })}>Trade in an Infamy card</button>
            <div className="row">
              <select value={disown} onChange={(e) => setDisown(e.target.value)} disabled={!mine.length}>
                <option value="">Abandon an island…</option>
                {mine.map((k) => <option key={k} value={k}>{boardFor(v.mapId).islands[k].name}</option>)}
              </select>
              <button disabled={!disown} onClick={() => send({ type: "acquireShip", method: "disown", island: disown })}>Abandon</button>
            </div>
            <button className={nothingLeft(v) ? "end-pulse" : ""} onClick={() => send({ type: "endTurn" })}>End turn without a ship</button>
          </div>
        )}
      </div>
    );
  }
  return (
    <div className="panel">
      <h3>Your turn</h3>
      <div className="row">
        {T.rolled === null ? (
          <button className="primary" onClick={() => send({ type: "roll" })}>🎲 Roll the sailing die</button>
        ) : (
          <span className="row">Rolled <Die n={T.rolled} size={24} /> · {T.pool} shared move{T.pool === 1 ? "" : "s"} left</span>
        )}
        <span className="spacer" style={{ flex: 1 }} />
        <button className={nothingLeft(v) ? "end-pulse" : ""} title={nothingLeft(v) ? "Nothing left to do this turn" : ""} disabled={T.rolled === null} onClick={() => send({ type: "endTurn" })}>End turn</button>
      </div>
    </div>
  );
}

function ShipPanel({ v, ship, hand, send, openThreat, openMarket, readOnly = false, onClose }: {
  v: GameView; ship: Ship; hand: Hand; send: (a: Action) => Promise<boolean>; openThreat: (t: Target) => void; openMarket: () => void;
  /** Just looking (any ship): no moves, upgrades or actions. */
  readOnly?: boolean;
  onClose?: () => void;
}) {
  const R = rulesFor(v);
  const board = boardFor(v.mapId);
  const me = v.you;
  const color = v.players[ship.owner].color;
  const key = portIsland(v, ship.sq);
  const isl = key ? board.islands[key] : null;
  const storm = inStorm(v.storm, ship.sq);
  const targets: Target[] = [];
  if (isl?.kind === "resource" && v.owners[isl.key] !== me) targets.push({ kind: "island", key: isl.key });
  for (const n of neighbors(ship.sq)) { const o = shipAt(v, n); if (o && o.owner !== me) targets.push({ kind: "ship", id: o.id }); }
  const digs = v.digs.map((_, i) => i).filter((i) => canDig(v, ship, i));
  const odds = (t: Target) => {
    if (t.kind === "island") return winChance(ship.cannons, board.islands[t.key].skulls);
    const o = v.ships.find((x) => x.id === t.id)!;
    return winChance(ship.cannons, o.cannons);
  };
  const moves = movesLeft(v, ship);
  const frozen = v.turn.rolled !== null && (v.turn.frozen.includes(ship.id) || v.turn.mastLeft[ship.id] === undefined);
  const where = isl ? `${isl.kind === "merchant" ? "Docked at" : "In the port of"} ${isl.name}` : "Open sea";
  const ups = [
    { item: "life" as const, name: "Lives", have: ship.lives, max: R.maxLives, effect: "Repair one life", full: "Full health" },
    { item: "cannon" as const, name: "Cannons", have: ship.cannons, max: R.maxCannons, effect: "+1 to battle rolls", full: "Fully armed" },
    { item: "mast" as const, name: "Masts", have: ship.masts, max: R.maxMasts, effect: v.turn.rolled === null ? "+1 move per turn" : "+1 move (from next turn)", full: "All sails up" },
  ];
  return (
    <div className="panel ship-panel" style={{ borderColor: `${color}88` }}>
      <div className="ship-head">
        <svg className="ship-portrait" viewBox="-24 -26 48 48" style={{ background: `radial-gradient(circle at 50% 60%, ${color}33, transparent 70%)` }}>
          <ShipArt color={color} lives={ship.lives} cannons={ship.cannons} masts={ship.masts} />
        </svg>
        <div className="ship-title">
          <h3>{ship.owner === me ? "Your ship" : `${v.players[ship.owner].name}'s ship`} <span className="coord">{label(ship.sq)}</span></h3>
          <span className="sub">{where}{storm && <span className="storm-badge">🌀 in the storm</span>}</span>
        </div>
        {readOnly ? <button className="link close-x" onClick={onClose} title="Close">×</button> : <div className={`moves-pill ${moves ? "" : "none"}`} title={frozen ? "Built after the roll: can't sail this turn" : "Moves left this turn (masts first, then the shared roll)"}>
          <b>{v.turn.rolled === null ? "–" : moves}</b>
          <span>{frozen ? "docked" : "moves"}</span>
        </div>}
      </div>
      <div className="upgrades">
        {ups.map((u) => {
          const maxed = u.have >= u.max;
          const afford = hasCards(hand, R.costs[u.item]);
          if (readOnly) return (
            <div key={u.item} className="up-card view">
              <span className="up-name">{u.name}</span>
              <span className="pips">{Array.from({ length: u.max }, (_, i) => <UpIcon key={i} kind={u.item} on={i < u.have} size={20} />)}</span>
              <span className="up-count">{u.have} / {u.max}</span>
            </div>
          );
          return (
            <button type="button" key={u.item} className={`up-card ${maxed ? "maxed" : afford ? "ready" : ""}`} disabled={maxed || !afford}
              onClick={() => send({ type: "build", item: u.item, ship: ship.id })}
              title={maxed ? "" : afford ? `Buy for ${fmtHand(R.costs[u.item])}` : `Needs ${fmtHand(R.costs[u.item])}`}>
              <span className="up-name">{u.name}</span>
              <span className="pips">{Array.from({ length: u.max }, (_, i) => <UpIcon key={i} kind={u.item} on={i < u.have} size={20} />)}</span>
              <span className="up-effect">{maxed ? u.full : u.effect}</span>
              <span className="up-buy">{maxed ? "Maxed" : <><span className="plus">+</span><Cost c={R.costs[u.item]} hand={hand} /></>}</span>
            </button>
          );
        })}
      </div>
      {!readOnly && (digs.length > 0 || isl?.kind === "merchant") && (
        <div className="ship-actions">
          {digs.map((i) => (
            <button key={i} className="act dig" onClick={() => send({ type: "dig", ship: ship.id, site: i })}>
              <span className="act-icon">✕</span><span><b>Dig for treasure</b><small>Dig site at {label(v.digs[i])}</small></span>
            </button>
          ))}
          {isl?.kind === "merchant" && (
            <button className="act market" disabled={storm || handTotal(hand) < 2} onClick={openMarket}
              title={handTotal(hand) < 2 ? "You need 2 cards to swap" : storm ? "The storm has closed this market" : ""}>
              <span className="act-icon">🛢️</span><span><b>Market</b><small>{storm ? "Closed by the storm" : "Swap any 2 cards for 1 of your choice"}</small></span>
            </button>
          )}
        </div>
      )}
      {!readOnly && targets.map((t) => {
        const why = attackProblem(v, me, ship.id, t);
        const foe = t.kind === "ship" ? v.ships.find((x) => x.id === t.id)! : null;
        const owner = foe ? foe.owner : v.owners[(t as { key: string }).key];
        const threatWhy = owner == null ? "unowned" : attackProblem(v, me, ship.id, t, true);
        const p = odds(t);
        const tisl = t.kind === "island" ? board.islands[t.key] : null;
        return (
          <div key={JSON.stringify(t)} className="target-card" style={{ borderLeftColor: owner != null ? v.players[owner].color : "#8fa3ad" }}>
            <div className="target-head">
              <b>{tisl ? tisl.name : `${v.players[foe!.owner].name}'s ship`}</b>
              <span className="muted">
                {tisl ? <>{"☠".repeat(tisl.skulls)} {owner != null ? `· ${v.players[owner].name}` : "· unclaimed"}</>
                  : <><UpIcon kind="life" size={13} /> {foe!.lives} <UpIcon kind="cannon" size={13} /> {foe!.cannons}</>}
              </span>
            </div>
            <div className="odds" title="Chance your attack wins (ties go to you)">
              <div className="odds-bar"><div style={{ width: `${Math.round(p * 100)}%`, background: p >= 0.6 ? "var(--good)" : p >= 0.4 ? "var(--accent)" : "var(--red)" }} /></div>
              <span>{Math.round(p * 100)}% to win</span>
            </div>
            <div className="row">
              <button className="danger small" disabled={!!why} title={why ?? ""} onClick={() => send({ type: "attack", ship: ship.id, target: t })}>⚔️ Attack</button>
              {owner != null && <button className="small" disabled={!!threatWhy} title={threatWhy ?? ""} onClick={() => openThreat(t)}>😠 Threaten</button>}
              {why && <span className="muted" style={{ fontSize: 12 }}>{why}</span>}
            </div>
          </div>
        );
      })}
    </div>
  );
}

function TradePanel({ v, open }: { v: GameView; open: (to: number | "table") => void }) {
  const partners = v.players.map((_, i) => i).filter((i) => i !== v.you && canTrade(v, v.you, i));
  return (
    <div className="panel">
      <h3>Trade</h3>
      {partners.length ? (
        <div className="col">
          {partners.length > 1 && <button className="primary small" onClick={() => open("table")}>📣 Offer to the table ({partners.length})</button>}
          <div className="row"><span className="muted" style={{ fontSize: 13 }}>{partners.length > 1 ? "Or with one captain:" : "Trade with:"}</span>
            {partners.map((i) => <button key={i} className="small" onClick={() => open(i)}><span className="dot" style={{ background: v.players[i].color }} />{v.players[i].name}</button>)}
          </div>
        </div>
      ) : (
        <span className="muted" style={{ fontSize: 13 }}>Get into a rival's port, next to their ship, or to a market to trade.</span>
      )}
    </div>
  );
}

function Stepper({ n, max, set }: { n: number; max: number; set: (n: number) => void }) {
  return (
    <span className="stepper">
      <button className="small" disabled={n <= 0} onClick={() => set(n - 1)}>−</button>
      <span className="n">{n}</span>
      <button className="small" disabled={n >= max} onClick={() => set(n + 1)}>+</button>
    </span>
  );
}

function OfferEditor({ v, editor, hand, secs, onCancel, onSend }: { v: GameView; editor: Editor; hand: Hand; secs: number | null; onCancel: () => void; onSend: (give: Hand, get: Hand) => void }) {
  const [give, setGive] = useState<Hand>(emptyHand());
  const [get, setGet] = useState<Hand>(emptyHand());
  const p = v.pending;
  let other = -1;
  if (editor.kind === "trade") other = editor.to;
  if (editor.kind === "counter" && p?.kind === "trade") other = p.from === v.you ? p.to : p.from;
  if (editor.kind === "counter" && p?.kind === "tableTrade") other = p.from;
  if (editor.kind === "threat") other = (editor.target.kind === "ship" ? v.ships.find((x) => x.id === (editor.target as { id: number }).id)?.owner : v.owners[editor.target.key]) ?? -1;
  if (editor.kind === "bribe" && p?.kind === "bribeWindow") other = p.attacker;
  const showGive = editor.kind !== "threat";
  const showGet = editor.kind !== "bribe";
  const title = { trade: "Offer a trade", table: "Offer to the table", counter: "Counteroffer", threat: "Make a threat", bribe: "Offer a bribe" }[editor.kind];
  const ok = (showGive ? handTotal(give) : 0) + (showGet ? handTotal(get) : 0) > 0 && hasCards(hand, give);
  return (
    <div className="modal-back">
      <div className="modal">
        <div className="row"><h2>{title}</h2>{secs !== null && <Timer secs={secs} />}</div>
        {other >= 0 && <span className="muted">With {v.players[other].name} ({v.players[other].cards} cards in hand)</span>}
        {editor.kind === "table" && <span className="muted">Everyone you can trade with sees this and can accept, decline or counter. You pick the deal.</span>}
        {editor.kind === "bribe" && p?.kind === "bribeWindow" && p.lastOffer && <span className="muted">They turned down {fmtHand(p.lastOffer)}.</span>}
        <div className="offer-grid">
          <span />
          {RESOURCES.map((r) => <span key={r} style={{ textAlign: "center" }}><ResIcon r={r} size={22} /></span>)}
          {showGive && <><span>You give</span>{RESOURCES.map((r) => <Stepper key={r} n={give[r]} max={hand[r]} set={(n) => setGive({ ...give, [r]: n })} />)}</>}
          {showGet && <><span>{editor.kind === "threat" ? "You demand" : "You get"}</span>{RESOURCES.map((r) => <Stepper key={r} n={get[r]} max={10} set={(n) => setGet({ ...get, [r]: n })} />)}</>}
        </div>
        <div className="row">
          <button className="primary" disabled={!ok} onClick={() => onSend(showGive ? give : emptyHand(), showGet ? get : emptyHand())}>Send</button>
          <button onClick={onCancel}>Cancel</button>
        </div>
      </div>
    </div>
  );
}

function PickCards({ title, text, hand, n, onPick, onCancel }: { title: string; text: string; hand: Hand; n: number; onPick: (r: Res[]) => void; onCancel?: () => void }) {
  const [picked, setPicked] = useState<Res[]>([]);
  const left = { ...hand };
  for (const r of picked) left[r]--;
  return (
    <div className="modal-back">
      <div className="modal">
        <h2>{title}</h2>
        <span>{text}</span>
        <div className="hand">{RESOURCES.map((r) => <button key={r} disabled={left[r] <= 0 || picked.length >= n} onClick={() => setPicked([...picked, r])}><ResIcon r={r} /> {left[r]}</button>)}</div>
        <span className="muted">Picked: {picked.length ? picked.join(", ") : "nothing"} <button className="link" onClick={() => setPicked([])}>clear</button></span>
        <div className="row">
          <button className="primary" disabled={picked.length !== n} onClick={() => onPick(picked)}>Confirm</button>
          {onCancel && <button onClick={onCancel}>Cancel</button>}
        </div>
      </div>
    </div>
  );
}

function MarketModal({ hand, onSwap, onCancel }: { hand: Hand; onSwap: (give: Res[], get: Res) => void; onCancel: () => void }) {
  const [give, setGive] = useState<Res[]>([]);
  const left = { ...hand };
  for (const r of give) left[r]--;
  return (
    <div className="modal-back">
      <div className="modal">
        <h2>🛢️ Market</h2>
        <span>Give any 2 cards:</span>
        <div className="hand">{RESOURCES.map((r) => <button key={r} disabled={left[r] <= 0 || give.length >= 2} onClick={() => setGive([...give, r])}><ResIcon r={r} /> {left[r]}</button>)}</div>
        <span className="muted">Giving: {give.join(", ") || "nothing"} <button className="link" onClick={() => setGive([])}>clear</button></span>
        <span>…and take 1:</span>
        <div className="hand">{RESOURCES.map((r) => <button key={r} className="good" disabled={give.length !== 2} onClick={() => onSwap(give, r)}><ResIcon r={r} /> {r}</button>)}</div>
        <button onClick={onCancel}>Close</button>
      </div>
    </div>
  );
}

function PendingModal({ v, send, secs, openCounter, openBribe, sirenShip, setSirenShip }: {
  v: GameView; send: (a: Action) => Promise<boolean>; secs: number | null; openCounter: () => void; openBribe: () => void;
  sirenShip: number | null; setSirenShip: (n: number | null) => void;
}) {
  const p = v.pending!;
  const me = v.you;
  const hand = v.players[me].hand!;
  const nm = (i: number) => v.players[i].name;
  const timer = secs !== null ? <Timer secs={secs} /> : null;
  const board = boardFor(v.mapId);
  switch (p.kind) {
    case "tableTrade":
      return p.from === me ? <TableTradeBoard v={v} send={send} timer={timer} /> : (
        <Modal title={`${nm(p.from)} offers the table a trade`} timer={timer}>
          <span>You get <b>{fmtHand(p.give)}</b></span>
          <span>You give <b>{fmtHand(p.get)}</b></span>
          <span className="muted" style={{ fontSize: 13 }}>Other captains can answer too; {nm(p.from)} picks one deal.</span>
          <div className="row">
            <button className="primary" disabled={!hasCards(hand, p.get)} onClick={() => send({ type: "respond", answer: "accept" })}>Accept</button>
            <button onClick={() => send({ type: "respond", answer: "reject" })}>Decline</button>
            <button onClick={openCounter}>Counter</button>
          </div>
        </Modal>
      );
    case "trade": {
      const theyGive = me === p.to ? p.give : p.get;
      const youGive = me === p.to ? p.get : p.give;
      const other = me === p.to ? p.from : p.to;
      return (
        <Modal title={`Trade with ${nm(other)}`} timer={timer}>
          <span>You get <b>{fmtHand(theyGive)}</b></span>
          <span>You give <b>{fmtHand(youGive)}</b></span>
          <div className="row">
            <button className="primary" disabled={!hasCards(hand, youGive)} onClick={() => send({ type: "respond", answer: "accept" })}>Accept</button>
            <button onClick={() => send({ type: "respond", answer: "reject" })}>Reject</button>
            <button disabled={p.counters >= 4} onClick={openCounter}>Counter</button>
          </div>
        </Modal>
      );
    }
    case "threat":
      return (
        <Modal title={`${nm(p.from)} threatens you`} timer={timer}>
          <span>They demand <b>{fmtHand(p.demand)}</b> or they may attack {targetName(v, p.target)}. Paying forms a treaty for the rest of their turn.</span>
          <div className="row">
            <button className="primary" disabled={!hasCards(hand, p.demand)} onClick={() => send({ type: "respond", answer: "accept" })}>Pay</button>
            <button className="danger" onClick={() => send({ type: "respond", answer: "reject" })}>Refuse</button>
          </div>
        </Modal>
      );
    case "bribeWindow": {
      const att = v.ships.find((x) => x.id === p.ship);
      return (
        <Modal title={`${nm(p.attacker)} attacks ${targetName(v, p.target)}`} timer={timer}>
          {att && <span className="muted">Their ship has {att.cannons} cannon{att.cannons === 1 ? "" : "s"}.</span>}
          {p.lastOffer && <span>They rejected {fmtHand(p.lastOffer)}. Raise your offer or fight.</span>}
          <div className="row">
            <button className="primary" onClick={openBribe}>Offer a bribe</button>
            <button className="danger" onClick={() => send({ type: "respond", answer: "reject" })}>Fight!</button>
          </div>
        </Modal>
      );
    }
    case "bribeOffer":
      return (
        <Modal title={`${nm(p.defender)} offers a bribe`} timer={timer}>
          <span>Take <b>{fmtHand(p.cards)}</b> and call off the attack? (Accepting forms a treaty.)</span>
          <div className="row">
            <button className="primary" onClick={() => send({ type: "respond", answer: "accept" })}>Take it</button>
            <button className="danger" onClick={() => send({ type: "respond", answer: "reject" })}>Reject</button>
          </div>
        </Modal>
      );
    case "freeResource":
      return (
        <Modal title="Scrape something together">
          <span>You have no islands and no Infamy cards: take one resource.</span>
          <div className="hand">{RESOURCES.map((r) => <button key={r} onClick={() => send({ type: "freeResource", res: r })}><ResIcon r={r} /> {r}</button>)}</div>
        </Modal>
      );
    case "placeShip":
      return null;
    case "treasure": {
      const def = TREASURE_BY_ID[p.card];
      const foes = v.players.map((_, i) => i).filter((i) => i !== me && !v.turn.treaties.includes(i));
      const enemyShips = v.ships.filter((x) => foes.includes(x.owner));
      const head = <div className="treasure-card"><b>{def.name}</b>{def.text}</div>;
      switch (def.choice) {
        case "res1":
          return <Modal title="Treasure!">{head}<div className="hand">{RESOURCES.map((r) => <button key={r} onClick={() => send({ type: "treasure", choice: { res: [r] } })}><ResIcon r={r} /> {r}</button>)}</div></Modal>;
        case "res2":
          return <PickCards title={def.name} text={def.text} hand={{ wood: 2, iron: 2, rum: 2, gold: 2 }} n={2} onPick={(res) => send({ type: "treasure", choice: { res } })} />;
        case "discard2":
          return <PickCards title={def.name} text={def.text} hand={hand} n={2} onPick={(res) => send({ type: "treasure", choice: { res } })} />;
        case "player":
          return (
            <Modal title="Treasure!">{head}
              <div className="row">{foes.map((i) => <button key={i} onClick={() => send({ type: "treasure", choice: { player: i } })}><span className="dot" style={{ background: v.players[i].color }} />{nm(i)} ({v.players[i].cards} cards)</button>)}</div>
            </Modal>
          );
        case "enemyShip":
          return (
            <Modal title="Treasure!">{head}
              <div className="col">{enemyShips.map((x) => <button key={x.id} onClick={() => send({ type: "treasure", choice: { ship: x.id } })}>{nm(x.owner)}'s ship at {label(x.sq)} (♥{x.lives})</button>)}</div>
            </Modal>
          );
        case "siren":
          if (sirenShip !== null) return null;
          return (
            <Modal title="Treasure!">{head}<span>Pick the ship, then click a square in the storm.</span>
              <div className="col">{enemyShips.map((x) => <button key={x.id} onClick={() => setSirenShip(x.id)}>{nm(x.owner)}'s ship at {label(x.sq)}</button>)}</div>
            </Modal>
          );
        case "sea":
        case "stormCenter":
          return null;
        case "tax":
          return (
            <Modal title="Treasure!">{head}
              <div className="row">
                <button onClick={() => send({ type: "treasure", choice: { option: "gold" } })}>Pay {hand.gold} gold</button>
                <button className="danger" onClick={() => send({ type: "treasure", choice: { option: "life" } })}>Lose a life</button>
              </div>
            </Modal>
          );
        case "deed":
          return null; // chosen on the map (DeedBar)
        default:
          return <Modal title="Treasure!">{head}</Modal>;
      }
      void board;
    }
  }
}

function TableTradeBoard({ v, send, timer }: { v: GameView; send: (a: Action) => Promise<boolean>; timer: React.ReactNode }) {
  const p = v.pending as Extract<NonNullable<GameView["pending"]>, { kind: "tableTrade" }>;
  const hand = v.players[v.you].hand!;
  const seats = Object.keys(p.answers).map(Number);
  const waiting = seats.filter((k) => p.answers[k].answer === "waiting").length;
  return (
    <Modal title="Your offer to the table" timer={waiting ? timer : null}>
      <span>You give <b>{fmtHand(p.give)}</b> for <b>{fmtHand(p.get)}</b></span>
      <div className="table-answers">
        {seats.map((k) => {
          const a = p.answers[k];
          const give = a.answer === "counter" ? a.give : p.give;
          const get = a.answer === "counter" ? a.get : p.get;
          const canDo = (a.answer === "accept" || a.answer === "counter") && hasCards(hand, give);
          return (
            <div key={k} className={`ta ${a.answer}`} style={{ borderLeftColor: v.players[k].color }}>
              <b>{v.players[k].name}</b>
              <span className="ta-status">
                {a.answer === "waiting" && <span className="thinking">thinking…</span>}
                {a.answer === "accept" && "✅ accepts"}
                {a.answer === "reject" && "❌ declines"}
                {a.answer === "counter" && <>🔁 counters: you give <b>{fmtHand(give)}</b>, get <b>{fmtHand(get)}</b></>}
              </span>
              {(a.answer === "accept" || a.answer === "counter") && (
                <button className="small primary" disabled={!canDo} title={canDo ? "" : "You don't have those cards"} onClick={() => send({ type: "pickTrade", with: k })}>Trade</button>
              )}
            </div>
          );
        })}
      </div>
      <div className="row">
        <button onClick={() => send({ type: "cancel" })}>Withdraw offer</button>
        {waiting > 0 && <span className="muted" style={{ fontSize: 13 }}>Waiting on {waiting}…</span>}
      </div>
    </Modal>
  );
}

/** Forged Deed: pick the two islands on the map, then confirm. */
function DeedBar({ v, deed, send }: { v: GameView; deed: { mine?: string; theirs?: string }; send: (a: Action) => Promise<boolean> }) {
  const board = boardFor(v.mapId);
  const nameOf = (k?: string) => (k ? `${board.islands[k].name} (${"☠".repeat(board.islands[k].skulls)})` : null);
  const owner = deed.theirs ? v.owners[deed.theirs] : null;
  return (
    <div className="deed-bar">
      <div className="treasure-card"><b>Forged Deed</b>{TREASURE_BY_ID.deed.text}</div>
      <div className="col" style={{ flex: 1 }}>
        <span>Give away: <b>{nameOf(deed.mine) ?? <span className="muted">click one of your islands</span>}</b></span>
        <span>Take: <b>{nameOf(deed.theirs) ?? <span className="muted">click an enemy island</span>}</b>{owner != null && <> from <span style={{ color: v.players[owner].color }}>{v.players[owner].name}</span></>}</span>
        <div className="row">
          <button className="primary" disabled={!deed.mine || !deed.theirs} onClick={() => send({ type: "treasure", choice: { island: deed.mine, island2: deed.theirs } })}>Swap islands</button>
          <button onClick={() => send({ type: "treasure", choice: { skip: true } })}>Keep my islands</button>
        </div>
      </div>
    </div>
  );
}

function Modal({ title, timer, children }: { title: string; timer?: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className="modal-back">
      <div className="modal">
        <div className="row"><h2>{title}</h2>{timer}</div>
        {children}
      </div>
    </div>
  );
}

function GameOver({ v, update }: { v: GameView; update: RoomUpdate }) {
  const socket = getSocket();
  const [hide, setHide] = useState(false);
  if (hide) return null;
  const order = v.players.map((p, i) => ({ ...p, i })).sort((a, b) => b.score - a.score);
  return (
    <div className="modal-back">
      <div className="modal winner-box">
        <h2>🏴‍☠️ {v.players[v.winner!].name} rules the seas!</h2>
        <ol style={{ textAlign: "left" }}>
          {order.map((p) => <li key={p.i}><span className="dot" style={{ background: p.color }} />{p.name}: {p.score} Infamy ({plural(shipsOf(v, p.i).length, "ship")}, {plural(islandsOf(v, p.i).length, "island")}, {plural(p.infamyCards, "Infamy card")})</li>)}
        </ol>
        <div className="row" style={{ justifyContent: "center" }}>
          {update.lobby.isHost && <button className="primary" onClick={() => emitAck("room:rematch")}>Rematch</button>}
          {update.lobby.isHost && <button onClick={() => socket.emit("room:abort")}>Back to lobby</button>}
          <button onClick={() => setHide(true)}>View the map</button>
        </div>
      </div>
    </div>
  );
}

function HostControls({ update }: { update: RoomUpdate }) {
  const socket = getSocket();
  const { lobby } = update;
  const v = update.game!;
  if (!lobby.isHost) return null;
  const away = lobby.seats.map((s, i) => ({ s, i })).filter(({ s, i }) => s.kind === "human" && !s.connected && v.players[i]?.kind === "human");
  return (
    <span className="row">
      <label className="check" style={{ gap: 6, fontSize: 13 }}>
        <input type="checkbox" checked={lobby.settings.slowAi} onChange={(e) => socket.emit("room:settings", { slowAi: e.target.checked })} /> 🐢 Slow AI
      </label>
      {away.map(({ s, i }) => <button key={i} className="small" onClick={() => socket.emit("room:standIn", i)}>AI plays for {s.name}</button>)}
      <button className="link" onClick={() => { if (confirm("End this game for everyone?")) socket.emit("room:abort"); }}>End game</button>
    </span>
  );
}
