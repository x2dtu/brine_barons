"use client";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { CardEnd, GameView, LogEntry, Res } from "../../../src/game/types";
import { ResIcon, RES_NAME } from "./Icons";

/** A card flying between two places on screen (hands, player counters, a market barrel, the board). */
export interface Flight {
  id: string;
  kind: "res" | "back" | "infamy";
  res?: Res;
  /** Seat whose counter it lands on (its count waits for the landing), or null. */
  toSeat: number | null;
  fromSel: string;
  toSel: string;
  delay: number;
}

const STAGGER = 170;
export const FLY_MS = 750;
const chipCards = (seat: number) => `.pchip[data-seat="${seat}"] .cardback`;

/** Screen spot for one end of a card move. */
function endSel(v: GameView, end: CardEnd, card: Res | null): string {
  if ("seat" in end) return end.seat === v.you && card ? `.hand .rcard-${card}` : chipCards(end.seat);
  if ("market" in end) return `[data-market="${end.market}"]`;
  return ".board-wrap";
}

/** Flights to start when playback reaches this entry. */
export function flightsFor(v: GameView, e: LogEntry): Flight[] {
  const fx = e.fx;
  if (!fx) return [];
  if (fx.draw) {
    const p = fx.draw.player;
    if (p === v.you) {
      // Our own draw: the identities are in the private line right after it.
      const priv = v.log.find((x) => x.n > e.n && x.fx?.drawn && x.who === p);
      const cards = priv?.fx?.drawn ?? [];
      if (cards.length) return cards.map((r, i) => ({ id: `${e.n}-${i}`, kind: "res", res: r, toSeat: p, fromSel: ".board-wrap", toSel: `.hand .rcard-${r}`, delay: i * STAGGER }));
    }
    return Array.from({ length: fx.draw.n }, (_, i) => ({ id: `${e.n}-${i}`, kind: "back", toSeat: p, fromSel: ".board-wrap", toSel: chipCards(p), delay: i * STAGGER }));
  }
  if (fx.infamy) {
    const p = fx.infamy.player;
    const fromSel = fx.infamy.from === "stash" && p === v.you ? ".hand .rcard-gold" : fx.infamy.from === "stash" ? chipCards(p) : ".board-wrap";
    return [{ id: `${e.n}-i`, kind: "infamy", toSeat: p, fromSel, toSel: `.pchip[data-seat="${p}"] .infamy-count`, delay: 0 }];
  }
  if (fx.moves) {
    const out: Flight[] = [];
    let t = 0;
    fx.moves.forEach((m, mi) => {
      const cards: (Res | null)[] = m.cards ?? Array.from({ length: m.n }, () => null);
      cards.slice(0, 10).forEach((c, k) => {
        out.push({
          id: `${e.n}-${mi}-${k}`,
          kind: c ? "res" : "back",
          res: c ?? undefined,
          toSeat: "seat" in m.to ? m.to.seat : null,
          fromSel: endSel(v, m.from, c),
          toSel: endSel(v, m.to, c),
          delay: t,
        });
        t += STAGGER;
      });
      t += 250; // a beat between directions (e.g. the two halves of a trade)
    });
    return out;
  }
  return [];
}

/** Starts flights as playback reaches entries, and reports which are still in the air. */
export function useFlights(v: GameView, current: LogEntry | null) {
  const [flights, setFlights] = useState<Flight[]>([]);
  const started = useRef(new Set<number>());
  useEffect(() => {
    if (!current || started.current.has(current.n)) return;
    started.current.add(current.n);
    const add = flightsFor(v, current);
    if (add.length) setFlights((f) => [...f, ...add]);
  }, [current, v]);
  const land = useCallback((id: string) => setFlights((f) => f.filter((x) => x.id !== id)), []);
  return { flights, land };
}

export function FlyLayer({ flights, land }: { flights: Flight[]; land: (id: string) => void }) {
  return <div className="fly-layer">{flights.map((f) => <Flyer key={f.id} f={f} land={land} />)}</div>;
}

function center(sel: string): { x: number; y: number } | null {
  const el = document.querySelector(sel);
  if (!el) return null;
  const r = el.getBoundingClientRect();
  if (!r.width) return null;
  return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
}

function Flyer({ f, land }: { f: Flight; land: (id: string) => void }) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const from = center(f.fromSel) ?? center(".board-wrap") ?? { x: innerWidth / 2, y: innerHeight / 2 };
    const to = center(f.toSel) ?? (f.toSeat !== null ? center(`.pchip[data-seat="${f.toSeat}"]`) : null) ?? center(".board-wrap") ?? from;
    // Cards fan out slightly, lift, then glide to where they're counted.
    const spread = ((Number(f.id.split("-").at(-1)) || 0) % 3) * 16 - 16;
    const dx = to.x - from.x, dy = to.y - from.y;
    const anim = el.animate(
      [
        { transform: `translate(${from.x}px, ${from.y}px) translate(-50%, -50%) scale(0.4) rotate(-12deg)`, opacity: 0 },
        { transform: `translate(${from.x + spread}px, ${from.y - 30}px) translate(-50%, -50%) scale(1.15) rotate(0deg)`, opacity: 1, offset: 0.3 },
        { transform: `translate(${from.x + dx}px, ${from.y + dy}px) translate(-50%, -50%) scale(0.55) rotate(8deg)`, opacity: 0.85 },
      ],
      { duration: FLY_MS, delay: f.delay, easing: "cubic-bezier(.45,.05,.35,1)", fill: "both" },
    );
    anim.onfinish = () => land(f.id);
    return () => anim.cancel();
  }, [f, land]);
  return (
    <div ref={ref} className="flyer">
      {f.kind === "res" && f.res ? <CardFace res={f.res} /> : f.kind === "infamy" ? <InfamyCard /> : <CardBack />}
    </div>
  );
}

export function CardFace({ res }: { res: Res }) {
  return (
    <div className={`mini-card rcard-${res}`}>
      <ResIcon r={res} size={30} />
      <span>{RES_NAME[res]}</span>
    </div>
  );
}

export function CardBack() {
  return (
    <div className="mini-card back">
      <svg width="30" height="30" viewBox="0 0 24 24"><path d="M12 3 L20 12 L12 21 L4 12 Z" fill="none" stroke="#e3c98a" strokeWidth="1.5" /><circle cx="12" cy="12" r="3" fill="#e3c98a" /></svg>
    </div>
  );
}

/** Infamy card: black with a pirate skull (same art face up and face down). */
export function InfamyCard({ small = false }: { small?: boolean }) {
  return (
    <div className={`mini-card infamy ${small ? "small" : ""}`}>
      <SkullIcon size={small ? 14 : 34} />
      {!small && <span>Infamy</span>}
    </div>
  );
}

export function SkullIcon({ size = 16 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" style={{ verticalAlign: "middle" }}>
      <path d="M5 21 L19 15 M5 15 L19 21" stroke="#f1ead6" strokeWidth="2.4" strokeLinecap="round" />
      <path d="M12 2.5 C6.5 2.5 4 6 4 10 C4 12.6 5.4 14 7 14.6 V17 H17 V14.6 C18.6 14 20 12.6 20 10 C20 6 17.5 2.5 12 2.5 Z" fill="#f1ead6" />
      <circle cx="8.8" cy="10" r="2.1" fill="#111" />
      <circle cx="15.2" cy="10" r="2.1" fill="#111" />
      <path d="M12 12 L10.8 14 H13.2 Z" fill="#111" />
      <path d="M9.5 17 V15.6 M12 17 V15.6 M14.5 17 V15.6" stroke="#111" strokeWidth="0.9" />
    </svg>
  );
}
