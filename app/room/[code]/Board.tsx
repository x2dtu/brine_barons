"use client";
import { memo } from "react";
import { COLS, ROWS, ROW_LETTERS, colOf, rowOf, label, neighbors, type Board as MapBoard, type Sq } from "../../../src/game/board";
import { boardFor, inStorm } from "../../../src/game/engine";
import type { GameView, LogEntry, Ship, Snap } from "../../../src/game/types";

export const CELL = 48;
const PAD = 22;
/**
 * Screen geometry. Normally rows run down and columns across; "transposed" (portrait phones) swaps them so the
 * 12 rows share the narrow width and each square gets bigger.
 */
export interface Geo {
  t: boolean;
  W: number;
  H: number;
  /** Top-left corner of a square. */
  sx: (q: Sq) => number;
  sy: (q: Sq) => number;
  cx: (q: Sq) => number;
  cy: (q: Sq) => number;
}
export function geo(t: boolean): Geo {
  const sx = (q: Sq) => PAD + (t ? rowOf(q) : colOf(q)) * CELL;
  const sy = (q: Sq) => PAD + (t ? colOf(q) : rowOf(q)) * CELL;
  return {
    t, sx, sy,
    W: PAD + (t ? ROWS : COLS) * CELL + 4,
    H: PAD + (t ? COLS : ROWS) * CELL + 4,
    cx: (q) => sx(q) + CELL / 2,
    cy: (q) => sy(q) + CELL / 2,
  };
}

export type Mark = "move" | "place" | "pick" | "target" | "storm";
const MARK_FILL: Record<Mark, string> = {
  move: "rgba(110, 230, 160, 0.30)",
  place: "rgba(240, 190, 90, 0.42)",
  pick: "rgba(240, 190, 90, 0.32)",
  target: "rgba(255, 90, 79, 0.38)",
  storm: "rgba(180, 150, 255, 0.42)",
};

/** Deterministic pseudo-random numbers per square, for decorations. */
const hash = (q: number, k: number) => {
  let h = (q * 374761393 + k * 668265263) >>> 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177) >>> 0;
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
};

export default function Board({ v, d, selected, marks, glowIslands, pickedIslands, glowShips, current, sailing, onCell, transposed = false }: {
  v: GameView;
  transposed?: boolean;
  d: Snap;
  selected: number | null;
  marks: Map<Sq, Mark>;
  glowIslands?: Set<string>;
  /** Islands chosen for something (solid highlight). */
  pickedIslands?: Set<string>;
  glowShips?: Set<number>;
  current: LogEntry | null;
  sailing: { ship: number; sq: Sq } | null;
  onCell: (sq: Sq) => void;
}) {
  const b = boardFor(v.mapId);
  const g = geo(transposed);
  const { W, H } = g;
  const across = transposed ? ROWS : COLS, down = transposed ? COLS : ROWS;
  const cells = Array.from({ length: ROWS * COLS }, (_, i) => i);
  const fx = current?.fx;
  return (
    <svg className="board-svg" viewBox={`0 0 ${W} ${H}`}>
      <defs>
        <linearGradient id="ocean" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#2178a0" />
          <stop offset="0.55" stopColor="#1a6489" />
          <stop offset="1" stopColor="#134d6c" />
        </linearGradient>
        <pattern id="waves" width="48" height="24" patternUnits="userSpaceOnUse">
          <path d="M0 14 q6 -5 12 0 t12 0" fill="none" stroke="rgba(255,255,255,0.07)" strokeWidth="1.4" />
          <path d="M24 3 q6 -4 12 0 t12 0" fill="none" stroke="rgba(255,255,255,0.05)" strokeWidth="1.2" />
        </pattern>
        <filter id="goo" x="-10%" y="-10%" width="120%" height="120%">
          <feGaussianBlur in="SourceGraphic" stdDeviation="5" result="b" />
          <feColorMatrix in="b" mode="matrix" values="1 0 0 0 0  0 1 0 0 0  0 0 1 0 0  0 0 0 20 -9" result="g" />
          <feComposite in="SourceGraphic" in2="g" operator="atop" />
        </filter>
        <filter id="soft"><feGaussianBlur stdDeviation="7" /></filter>
        <filter id="shadow" x="-30%" y="-30%" width="160%" height="160%">
          <feDropShadow dx="0" dy="2" stdDeviation="1.6" floodColor="#001018" floodOpacity="0.55" />
        </filter>
        <radialGradient id="stormGrad">
          <stop offset="0" stopColor="#2b2350" stopOpacity="0.75" />
          <stop offset="0.7" stopColor="#3a3168" stopOpacity="0.55" />
          <stop offset="1" stopColor="#4a4080" stopOpacity="0.25" />
        </radialGradient>
        <clipPath id="sea"><rect x={PAD} y={PAD} width={across * CELL} height={down * CELL} rx={10} /></clipPath>
      </defs>
      <g clipPath="url(#sea)">
        <rect x={PAD} y={PAD} width={across * CELL} height={down * CELL} fill="url(#ocean)" />
        <g className="waves"><rect x={PAD - 48} y={PAD} width={across * CELL + 96} height={down * CELL} fill="url(#waves)" /></g>
        {Array.from({ length: across - 1 }, (_, c) => <line key={`c${c}`} x1={PAD + (c + 1) * CELL} y1={PAD} x2={PAD + (c + 1) * CELL} y2={PAD + down * CELL} stroke="rgba(255,255,255,0.06)" strokeDasharray="2 4" />)}
        {Array.from({ length: down - 1 }, (_, r) => <line key={`r${r}`} x1={PAD} y1={PAD + (r + 1) * CELL} x2={PAD + across * CELL} y2={PAD + (r + 1) * CELL} stroke="rgba(255,255,255,0.06)" strokeDasharray="2 4" />)}
        <Land b={b} g={g} />
        {/* owned ports get a colored ring */}
        {cells.filter((q) => b.kind[q] === "port").map((q) => {
          const owner = d.owners[b.islandAt[q]!];
          return owner != null ? <circle key={`o${q}`} cx={g.cx(q)} cy={g.cy(q)} r={CELL * 0.4} fill="none" stroke={v.players[owner].color} strokeWidth={2.5} strokeDasharray="5 3" opacity={0.9} /> : null;
        })}
        <Badges g={g} b={b} v={v} d={d} glowIslands={glowIslands} pickedIslands={pickedIslands} flagFx={fx?.flag} />
        {/* dig sites */}
        {d.digs.map((q, i) => {
          const dup = d.digs.filter((x) => x === q).length > 1;
          const ox = dup ? (i % 2 ? 6 : -6) : 0;
          return (
            <g key={`d${i}`} className="dig" style={{ transform: `translate(${g.cx(q) + ox}px, ${g.cy(q)}px)` }}>
              <g filter="url(#shadow)" strokeLinecap="round">
                <path d="M-9 -8 Q0 1 9 9" stroke="#c4271b" strokeWidth={5} fill="none" />
                <path d="M9 -9 Q1 -1 -9 9" stroke="#d63a2c" strokeWidth={5} fill="none" />
              </g>
            </g>
          );
        })}
        {[...marks].map(([q, m]) => (
          <rect key={`m${q}`} className="mark" x={g.sx(q) + 4} y={g.sy(q) + 4} width={CELL - 8} height={CELL - 8} rx={12} fill={MARK_FILL[m]} stroke={m === "target" ? "#ff5a4f" : "rgba(255,255,255,0.35)"} strokeWidth={1.2} />
        ))}
        {/* storm */}
        <g className="storm" style={{ transform: `translate(${g.cx(d.storm)}px, ${g.cy(d.storm)}px)` }} pointerEvents="none">
          <rect x={-CELL * 1.5} y={-CELL * 1.5} width={CELL * 3} height={CELL * 3} rx={22} fill="url(#stormGrad)" stroke="#c3b5ff" strokeWidth={2} strokeDasharray="9 6" />
          <g className="spin">
            <path d="M0 0 C 10 -4, 14 8, 4 14 C -10 20, -22 4, -14 -10 C -6 -24, 18 -26, 28 -10" fill="none" stroke="rgba(220,210,255,0.55)" strokeWidth={4} strokeLinecap="round" />
            <path d="M0 0 C -10 4, -14 -8, -4 -14 C 10 -20, 22 -4, 14 10 C 6 24, -18 26, -28 10" fill="none" stroke="rgba(220,210,255,0.35)" strokeWidth={3} strokeLinecap="round" />
          </g>
          {[[-40, -38], [30, -30], [-28, 34], [38, 36], [0, -52]].map(([x, y], i) => (
            <g key={i} className="rain" style={{ animationDelay: `${i * 0.23}s` }}>
              <line x1={x} y1={y} x2={x - 5} y2={y + 12} stroke="rgba(200,210,255,0.5)" strokeWidth={1.5} />
            </g>
          ))}
        </g>
      </g>
      {/* coordinates */}
      {Array.from({ length: across }, (_, c) => <text key={`n${c}`} x={PAD + c * CELL + CELL / 2} y={15} textAnchor="middle" fontSize={transposed ? 15 : 11} fill="#8fa3ad">{transposed ? ROW_LETTERS[c] : c + 1}</text>)}
      {Array.from({ length: down }, (_, r) => <text key={`l${r}`} x={10} y={PAD + r * CELL + CELL / 2 + 4} textAnchor="middle" fontSize={transposed ? 14 : 11} fill="#8fa3ad">{transposed ? r + 1 : ROW_LETTERS[r]}</text>)}
      {/* a ship going down */}
      {fx?.sunk && (
        <g style={{ transform: `translate(${g.cx(fx.sunk.sq)}px, ${g.cy(fx.sunk.sq)}px)` }} pointerEvents="none">
          <circle className="splash" r={10} fill="none" stroke="#e6f6ff" strokeWidth={2} />
          <g className="sinking"><ShipArt color={v.players[fx.sunk.owner].color} lives={0} cannons={0} masts={0} /></g>
        </g>
      )}
      {d.ships.map((s) => (
        <ShipIcon key={s.id} g={g} s={s} at={sailing?.ship === s.id ? sailing.sq : s.sq} color={v.players[s.owner].color}
          selected={selected === s.id} glow={!!glowShips?.has(s.id)} hit={fx?.hit === s.id} />
      ))}
      {cells.map((q) => (
        <rect key={`k${q}`} x={g.sx(q)} y={g.sy(q)} width={CELL} height={CELL} fill="transparent" style={{ cursor: "pointer" }} onClick={() => onCell(q)}>
          <title>{tooltip(v, d, q)}</title>
        </rect>
      ))}
    </svg>
  );
}

/** Islands: soft shallows, sandy beaches and green interiors merged into organic shapes. Static per map. */
const Land = memo(function Land({ b, g }: { b: MapBoard; g: Geo }) {
  const land = b.kind.map((k, q) => (k === "land" || k === "rock" ? q : -1)).filter((q) => q >= 0);
  const ports = b.kind.map((k, q) => (k === "port" ? q : -1)).filter((q) => q >= 0);
  const same = (p: Sq, q: Sq) => b.kind[p] === b.kind[q] && b.islandAt[p] === b.islandAt[q];
  const links = land.flatMap((q) => neighbors(q).filter((n) => n > q && same(q, n)).map((n) => [q, n] as const));
  const colors = (q: Sq): [string, string] => {
    if (b.kind[q] === "rock") return ["#9a8f7c", "#7a6f5e"];
    return b.islands[b.islandAt[q]!].kind === "merchant" ? ["#e7d19c", "#c29a5c"] : ["#ecd9a2", "#4e8f45"];
  };
  const layer = (r: number, which: 0 | 1) => (
    <g filter="url(#goo)">
      {land.map((q) => <circle key={q} cx={g.cx(q)} cy={g.cy(q)} r={r} fill={colors(q)[which]} />)}
      {links.map(([p, q]) => <line key={`${p}-${q}`} x1={g.cx(p)} y1={g.cy(p)} x2={g.cx(q)} y2={g.cy(q)} stroke={colors(p)[which]} strokeWidth={r * 2} />)}
    </g>
  );
  return (
    <g pointerEvents="none">
      <g filter="url(#soft)" opacity={0.55}>
        {land.map((q) => <circle key={q} cx={g.cx(q)} cy={g.cy(q)} r={CELL * 0.78} fill="#7fd3dc" />)}
        {ports.map((q) => <circle key={`p${q}`} cx={g.cx(q)} cy={g.cy(q)} r={CELL * 0.5} fill="#8fe0e6" />)}
      </g>
      {ports.map((q) => <circle key={`l${q}`} cx={g.cx(q)} cy={g.cy(q)} r={CELL * 0.42} fill="#3fa3c0" opacity={0.65} />)}
      {layer(CELL * 0.6, 0)}
      {layer(CELL * 0.43, 1)}
      {/* barriers: long sandbars */}
      {b.barrierList.map(([p, q], i) => {
        // The strip runs along the edge the two squares share (on screen).
        const sameRow = g.sy(p) === g.sy(q);
        const ex = Math.max(g.sx(p), g.sx(q)), ey = Math.max(g.sy(p), g.sy(q));
        const [xa, ya, xb, yb] = sameRow ? [ex, g.sy(p) - 2, ex, g.sy(p) + CELL + 2] : [g.sx(p) - 2, ey, g.sx(p) + CELL + 2, ey];
        return (
          <g key={`b${i}`}>
            <line x1={xa} y1={ya} x2={xb} y2={yb} stroke="#8fe0e6" strokeWidth={16} strokeLinecap="round" opacity={0.35} />
            <line x1={xa} y1={ya} x2={xb} y2={yb} stroke="#e3cd93" strokeWidth={8} strokeLinecap="round" />
            <line x1={xa} y1={ya} x2={xb} y2={yb} stroke="#c8ab6c" strokeWidth={2.5} strokeLinecap="round" strokeDasharray="3 7" />
          </g>
        );
      })}
      {/* decorations */}
      {land.map((q) => {
        const kind = b.kind[q] === "rock" ? "rock" : b.islands[b.islandAt[q]!].kind;
        const items = [0, 1, 2].map((k) => ({ x: g.cx(q) + (hash(q, k) - 0.5) * CELL * 0.5, y: g.cy(q) + (hash(q, k + 7) - 0.5) * CELL * 0.5, s: 0.7 + hash(q, k + 13) * 0.5 }));
        if (kind === "rock") return <g key={q}>{items.slice(0, 2).map((t, k) => <ellipse key={k} cx={t.x} cy={t.y} rx={4 * t.s} ry={3 * t.s} fill="#5f574a" opacity={0.8} />)}</g>;
        if (kind === "merchant") return (
          <g key={q}>{items.slice(0, 1).map((t, k) => (
            <g key={k} transform={`translate(${t.x}, ${t.y})`}>
              <rect x={-5} y={-2} width={10} height={7} fill="#8a5a2b" stroke="#4a2e12" strokeWidth={0.8} />
              <path d="M-7 -2 L0 -8 L7 -2 Z" fill="#b5462e" stroke="#4a2e12" strokeWidth={0.8} />
            </g>
          ))}</g>
        );
        return (
          <g key={q}>{items.map((t, k) => (
            <g key={k} transform={`translate(${t.x}, ${t.y}) scale(${t.s})`}>
              <circle r={5} fill="#2f6e35" />
              <circle cx={-1.5} cy={-1.5} r={2.6} fill="#5aa452" />
            </g>
          ))}</g>
        );
      })}
      {/* anchors */}
      {ports.map((q) => (
        <g key={`a${q}`} transform={`translate(${g.cx(q)}, ${g.cy(q)})`} opacity={0.55} stroke="#0d3446" strokeWidth={2} fill="none" strokeLinecap="round">
          <circle cx={0} cy={-8} r={2.6} />
          <line x1={0} y1={-5.5} x2={0} y2={9} />
          <line x1={-5} y1={-2} x2={5} y2={-2} />
          <path d="M-9 3 Q-8 10 0 10 Q8 10 9 3" />
        </g>
      ))}
    </g>
  );
});

function Badges({ g, b, v, d, glowIslands, pickedIslands, flagFx }: { g: Geo; b: MapBoard; v: GameView; d: Snap; glowIslands?: Set<string>; pickedIslands?: Set<string>; flagFx?: string }) {
  return (
    <>
      {Object.values(b.islands).map((isl) => {
        const mr = isl.squares.reduce((t, q) => t + rowOf(q), 0) / isl.squares.length;
        const mc = isl.squares.reduce((t, q) => t + colOf(q), 0) / isl.squares.length;
        const q = [...isl.squares].sort((p, r) => Math.hypot(rowOf(p) - mr, colOf(p) - mc) - Math.hypot(rowOf(r) - mr, colOf(r) - mc) || p - r)[0];
        const x = g.cx(q), y = g.cy(q);
        const owner = d.owners[isl.key];
        const w = 14 + isl.skulls * 13;
        return (
          <g key={isl.key} pointerEvents="none">
            {glowIslands?.has(isl.key) && isl.squares.map((s) => <circle key={s} className="glow" cx={g.cx(s)} cy={g.cy(s)} r={CELL * 0.55} fill="none" stroke="#ffe08a" strokeWidth={3} />)}
            {pickedIslands?.has(isl.key) && isl.squares.map((s) => <circle key={`p${s}`} cx={g.cx(s)} cy={g.cy(s)} r={CELL * 0.58} fill="rgba(255,224,138,0.22)" stroke="#fff2b8" strokeWidth={3.5} />)}
            {isl.kind === "merchant" ? (
              <g transform={`translate(${x}, ${y})`} filter="url(#shadow)" data-market={isl.key}>
                <rect x={-9} y={-11} width={18} height={22} rx={6} fill="#a8692f" stroke="#4a2a0e" strokeWidth={1.2} />
                <line x1={-9} y1={-4} x2={9} y2={-4} stroke="#3f3f3f" strokeWidth={2} />
                <line x1={-9} y1={4} x2={9} y2={4} stroke="#3f3f3f" strokeWidth={2} />
                <line x1={-3} y1={-11} x2={-3} y2={11} stroke="#7a4a1e" strokeWidth={0.8} />
                <line x1={3} y1={-11} x2={3} y2={11} stroke="#7a4a1e" strokeWidth={0.8} />
              </g>
            ) : (
              <g filter="url(#shadow)">
                <rect x={x - w / 2} y={y - 10} width={w} height={20} rx={10} fill="rgba(25,20,15,0.78)" stroke="rgba(255,240,200,0.4)" />
                {Array.from({ length: isl.skulls }, (_, k) => <Skull key={k} x={x - (isl.skulls - 1) * 6.5 + k * 13} y={y} />)}
              </g>
            )}
            {owner != null && (
              <g key={`${isl.key}-${owner}`} className={flagFx === isl.key ? "flag-pop" : ""} style={{ transform: `translate(${x + (isl.kind === "merchant" ? 10 : w / 2 - 2)}px, ${y - 24}px)` }}>
                <line x1={0} y1={0} x2={0} y2={20} stroke="#3a2a12" strokeWidth={2.2} strokeLinecap="round" />
                <path className="flutter" d="M1 1 Q8 -1 15 3 Q8 6 1 9 Z" fill={v.players[owner].color} stroke="#111" strokeWidth={0.7} />
              </g>
            )}
          </g>
        );
      })}
    </>
  );
}

function Skull({ x, y }: { x: number; y: number }) {
  return (
    <g transform={`translate(${x}, ${y})`}>
      <path d="M-5 -1 C-5 -6 5 -6 5 -1 C5 2 3 2 3 4 H-3 C-3 2 -5 2 -5 -1 Z" fill="#f3ead2" />
      <circle cx={-2} cy={-1} r={1.3} fill="#1e1a14" />
      <circle cx={2} cy={-1} r={1.3} fill="#1e1a14" />
      <path d="M-4 6 L4 3 M-4 3 L4 6" stroke="#f3ead2" strokeWidth={1.3} strokeLinecap="round" />
    </g>
  );
}

function tooltip(v: GameView, d: Snap, q: Sq): string {
  const b = boardFor(v.mapId);
  const parts = [label(q)];
  const key = b.islandAt[q];
  if (key) {
    const isl = b.islands[key];
    const owner = d.owners[key];
    parts.push(`${isl.name}${b.kind[q] === "port" ? " (port)" : ""}${isl.kind === "merchant" ? ", market" : `, ${isl.skulls} skull${isl.skulls > 1 ? "s" : ""}`}${owner != null ? `, ${v.players[owner].name}` : ""}`);
  } else if (b.kind[q] === "rock") parts.push("island (no port)");
  const ship = d.ships.find((s) => s.sq === q);
  if (ship) parts.push(`${v.players[ship.owner].name}'s ship: ${ship.lives} lives, ${ship.cannons} cannons, ${ship.masts} masts`);
  if (d.digs.includes(q)) parts.push("dig site");
  if (inStorm(d.storm, q)) parts.push("in the storm");
  return parts.join(" · ");
}

function ShipIcon({ g, s, at, color, selected, glow, hit }: { g: Geo; s: Ship; at: Sq; color: string; selected: boolean; glow: boolean; hit: boolean }) {
  return (
    <g className="ship-pos" style={{ transform: `translate(${g.cx(at)}px, ${g.cy(at)}px)` }} pointerEvents="none">
      {(selected || glow) && (
        <ellipse cx={0} cy={4} rx={22} ry={19} fill={selected ? "rgba(255,255,255,0.12)" : "rgba(255,90,79,0.12)"} stroke={selected ? "#fff" : "#ff5a4f"} strokeWidth={2.2} strokeDasharray={selected ? "" : "5 3"} className={glow && !selected ? "glow" : ""} />
      )}
      <g className={`bob ${hit ? "hit" : ""}`} style={{ animationDelay: `${(s.id % 5) * 0.37}s` }}>
        <g transform="scale(1.15)"><ShipArt color={color} lives={s.lives} cannons={s.cannons} masts={s.masts} /></g>
      </g>
    </g>
  );
}

export function ShipArt({ color, lives, cannons, masts }: { color: string; lives: number; cannons: number; masts: number }) {
  return (
    <g filter="url(#shadow)">
      <ellipse cx={0} cy={11} rx={17} ry={3.5} fill="rgba(230,250,255,0.25)" />
      {masts >= 2 && (
        <g>
          <line x1={-8} y1={4} x2={-8} y2={-11} stroke="#4a2c12" strokeWidth={1.6} />
          <path d="M-7.5 -10 C-2 -7 -2 -2 -7.5 1 Z" fill="#efe6cf" stroke="#8a7f68" strokeWidth={0.6} />
        </g>
      )}
      <line x1={2} y1={5} x2={2} y2={-19} stroke="#4a2c12" strokeWidth={2} />
      <path d="M2.5 -17 C12 -12 12 -3 2.5 1 Z" fill="#f6efdc" stroke="#8a7f68" strokeWidth={0.7} />
      <circle cx={6} cy={-8} r={2.6} fill={color} stroke="#222" strokeWidth={0.5} />
      {masts >= 1 && <path d="M1.5 -14 C-6 -10 -6 -3 1.5 0 Z" fill="#efe6cf" stroke="#8a7f68" strokeWidth={0.6} />}
      <path d="M2 -19 Q7 -20.5 11 -18 Q7 -16.5 2 -16 Z" fill={color} stroke="#222" strokeWidth={0.5} className="flutter" />
      <path d="M-17 2 C-13 12 13 12 17 2 Z" fill="#7b4b26" stroke="#3b220f" strokeWidth={1.1} />
      <path d="M-16 3.4 C-11 9 11 9 16 3.4" stroke={color} strokeWidth={2.4} fill="none" />
      {Array.from({ length: cannons }, (_, i) => <circle key={i} cx={-6 + i * 10} cy={6.2} r={2} fill="#151515" stroke="#c9b48a" strokeWidth={0.6} />)}
      {Array.from({ length: 3 }, (_, i) => (
        <path key={`h${i}`} transform={`translate(${-8 + i * 8}, 16)`} d="M0 2.6 L-3 -0.4 A1.6 1.6 0 0 1 0 -1.6 A1.6 1.6 0 0 1 3 -0.4 Z"
          fill={i < lives ? "#ff4d5e" : "rgba(10,20,30,0.45)"} stroke="#2a0a0e" strokeWidth={0.6} />
      ))}
    </g>
  );
}
