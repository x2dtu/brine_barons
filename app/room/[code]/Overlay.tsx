"use client";
import { useState } from "react";
import { label } from "../../../src/game/board";
import { TREASURE_BY_ID } from "../../../src/game/treasure";
import type { GameView, LogEntry } from "../../../src/game/types";
import { Die, ResCard } from "./Icons";

/** Big animated card over the board for dice, battles, treasure and other headline events. */
export function Spotlight({ v, e }: { v: GameView; e: LogEntry | null }) {
  if (!e?.fx) return null;
  const fx = e.fx;
  const who = e.who !== undefined ? v.players[e.who] : null;
  const color = who?.color ?? "#e8b04a";
  let body: React.ReactNode = null;
  if (fx.deal) {
    const icon = fx.deal.ok ? { trade: "🤝", threat: "💰", bribe: "🤝" }[fx.deal.kind] : { trade: "❌", threat: "😤", bribe: "⚔️" }[fx.deal.kind];
    body = (
      <div className={`spot-deal ${fx.deal.ok ? "ok" : "no"}`}>
        <span className="big">{icon}</span>
        <span className="deal-title">{fx.deal.title}</span>
        <span className="deal-text">{e.text}</span>
      </div>
    );
  } else if (fx.embargo) {
    body = (
      <div className="spot-embargo">
        <span className="who" style={{ color }}>{who?.name ?? v.players[v.turn.player].name}</span>
        <span>declares a Harbor Embargo on</span>
        <div className="embargo-card"><ResCard r={fx.embargo} n={0} /></div>
        <span className="note">Everyone hands over all their {fx.embargo}!</span>
      </div>
    );
  } else if (fx.battle) {
    const bt = fx.battle;
    const att = v.players[bt.att];
    const def = bt.def !== null ? v.players[bt.def] : null;
    body = (
      <div className="spot-battle">
        <div className="side">
          <span className="who" style={{ color: att.color }}>{att.name}</span>
          <div className="row"><Die n={bt.a} size={44} rolling color="#fff3d6" /> <span className="bonus">+{bt.ab}</span></div>
          <span className="total">{bt.a + bt.ab}</span>
        </div>
        <span className="vs">⚔️</span>
        <div className="side">
          <span className="who" style={{ color: def?.color ?? "#d9cfb8" }}>{bt.target}</span>
          <div className="row"><Die n={bt.d} size={44} rolling delay={120} color="#e9e2ff" /> <span className="bonus">+{bt.db}</span></div>
          <span className="total">{bt.d + bt.db}</span>
        </div>
        <div className={`verdict ${bt.win ? "good" : "bad"}`}>{bt.win ? `${att.name} wins!` : `${att.name} is driven off!`}</div>
      </div>
    );
  } else if (fx.card) {
    const def = TREASURE_BY_ID[fx.card];
    body = (
      <div className="spot-treasure">
        <span className="muted-dark">{who?.name} digs up…</span>
        <div className="treasure-card flip"><b>{def.name}</b>{def.text}</div>
      </div>
    );
  } else if (fx.roll) {
    body = (
      <div className="spot-roll">
        <span className="who" style={{ color }}>{who?.name} rolls{fx.roll.length > 1 ? " for a ship" : ""}</span>
        <div className="row">{fx.roll.map((n, i) => <Die key={i} n={n} size={58} rolling delay={i * 120} />)}</div>
        {fx.roll.length === 1 && fx.roll[0] === 1 && <span className="note">A 1! The storm moves.</span>}
        {fx.roll.length === 2 && <span className="note">{fx.roll[0] === fx.roll[1] ? "Doubles! A new ship." : "No doubles."}</span>}
      </div>
    );
  } else if (fx.storm) {
    body = <div className="spot-simple"><span className="big">🌀</span>The storm moves to {label(fx.storm.to)}</div>;
  } else if (fx.sunk) {
    body = <div className="spot-simple"><span className="big">☠️</span><span style={{ color: v.players[fx.sunk.owner].color }}>{v.players[fx.sunk.owner].name}</span>'s ship sinks!</div>;
  } else if (fx.flag) {
    body = <div className="spot-simple"><span className="big">🏴‍☠️</span>{e.text}</div>;
  }
  if (!body) return null;
  return (
    <div className="spotlight" key={e.n} style={{ borderColor: color, boxShadow: `0 10px 40px rgba(0,0,0,.5), 0 0 24px ${color}55` }}>
      {body}
    </div>
  );
}

/** Running list of this turn's events over the board. */
export function Feed({ v, shown, idle }: { v: GameView; shown: number; idle: boolean }) {
  const [open, setOpen] = useState(true);
  const upto = v.log.filter((e) => e.n <= shown);
  let start = upto.length - 1;
  while (start > 0 && upto[start].kind !== "turn") start--;
  const lines = upto.slice(Math.max(start, upto.length - 7));
  if (!open) return <button className="feed-toggle" onClick={() => setOpen(true)}>📜 Events</button>;
  return (
    <div className={`feed ${idle ? "idle" : ""}`}>
      <button className="feed-close" onClick={() => setOpen(false)} title="Hide">×</button>
      {lines.map((e, i) => (
        <div key={e.n} className={`fl ${e.kind ?? ""} ${i === lines.length - 1 ? "newest" : ""}`} style={{ borderLeftColor: e.who !== undefined ? v.players[e.who].color : "transparent" }}>
          {e.text}
        </div>
      ))}
    </div>
  );
}
