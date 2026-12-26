"use client";
import type { Res } from "../../../src/game/types";

/** Small SVG resource icons (crisper and more consistent than emoji). */
export function ResIcon({ r, size = 18 }: { r: Res; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-label={r} style={{ verticalAlign: "middle", flexShrink: 0 }}>
      {r === "wood" && (
        <g>
          <rect x="2" y="12" width="17" height="7" rx="3.5" fill="#9a6232" stroke="#4d2c12" strokeWidth="1" />
          <ellipse cx="19" cy="15.5" rx="3" ry="3.5" fill="#e2b77a" stroke="#4d2c12" strokeWidth="1" />
          <circle cx="19" cy="15.5" r="1.3" fill="none" stroke="#a87a43" strokeWidth="0.8" />
          <rect x="5" y="5" width="14" height="7" rx="3.5" fill="#b0743d" stroke="#4d2c12" strokeWidth="1" />
          <ellipse cx="19" cy="8.5" rx="3" ry="3.5" fill="#ecc68e" stroke="#4d2c12" strokeWidth="1" />
          <circle cx="19" cy="8.5" r="1.3" fill="none" stroke="#a87a43" strokeWidth="0.8" />
        </g>
      )}
      {r === "iron" && (
        <g>
          <path d="M3 17 L6 10 H18 L21 17 Z" fill="#7d8b96" stroke="#2f3a42" strokeWidth="1" />
          <path d="M6 10 L8 5 H16 L18 10 Z" fill="#a9b6bf" stroke="#2f3a42" strokeWidth="1" />
          <path d="M9 6.5 H14" stroke="#e6eef2" strokeWidth="1.2" strokeLinecap="round" />
        </g>
      )}
      {r === "rum" && (
        <g>
          <path d="M10 2 H14 V7 C14 8 17 9 17 12 V20 C17 21.5 16 22 15 22 H9 C8 22 7 21.5 7 20 V12 C7 9 10 8 10 7 Z" fill="#7a3d12" stroke="#2c1406" strokeWidth="1" />
          <rect x="9.5" y="1.5" width="5" height="2.5" rx="0.8" fill="#c9a26a" />
          <rect x="7.6" y="13" width="8.8" height="5" rx="1" fill="#efe2bf" />
          <path d="M10 15.5 H14" stroke="#7a3d12" strokeWidth="1" />
          <path d="M9 10 C9 9.5 9.6 9 10 9" stroke="#e0a56b" strokeWidth="1" fill="none" />
        </g>
      )}
      {r === "gold" && (
        <g>
          <ellipse cx="12" cy="18" rx="8" ry="3.2" fill="#b8860b" stroke="#5c4100" strokeWidth="1" />
          <ellipse cx="12" cy="14.5" rx="8" ry="3.2" fill="#d4a017" stroke="#5c4100" strokeWidth="1" />
          <ellipse cx="12" cy="11" rx="8" ry="3.2" fill="#f2c94c" stroke="#5c4100" strokeWidth="1" />
          <ellipse cx="12" cy="11" rx="4.5" ry="1.6" fill="none" stroke="#b8860b" strokeWidth="0.9" />
        </g>
      )}
    </svg>
  );
}

export const RES_NAME: Record<Res, string> = { wood: "Wood", iron: "Iron", rum: "Rum", gold: "Gold" };

/** A die face with pips. */
export function Die({ n, size = 34, color = "#f4ecd8", rolling = false, delay = 0 }: { n: number; size?: number; color?: string; rolling?: boolean; delay?: number }) {
  const pips: Record<number, [number, number][]> = {
    1: [[12, 12]], 2: [[7, 7], [17, 17]], 3: [[7, 7], [12, 12], [17, 17]],
    4: [[7, 7], [17, 7], [7, 17], [17, 17]], 5: [[7, 7], [17, 7], [12, 12], [7, 17], [17, 17]],
    6: [[7, 6], [17, 6], [7, 12], [17, 12], [7, 18], [17, 18]],
  };
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" className={rolling ? "die-roll" : ""} style={{ animationDelay: `${delay}ms` }}>
      <rect x="1" y="1" width="22" height="22" rx="5" fill={color} stroke="#3a2a12" strokeWidth="1.2" />
      {(pips[n] ?? []).map(([x, y], i) => <circle key={i} cx={x} cy={y} r="2.2" fill="#2a1d0c" />)}
    </svg>
  );
}

/** A resource card (hand display). */
export function ResCard({ r, n, onClick, disabled, small }: { r: Res; n: number; onClick?: () => void; disabled?: boolean; small?: boolean }) {
  const cls = `rcard rcard-${r} ${n ? "" : "empty"} ${n > 1 ? "stack" : ""} ${small ? "small" : ""} ${onClick ? "clickable" : ""}`;
  return (
    <button type="button" className={cls} onClick={onClick} disabled={disabled || !onClick} tabIndex={onClick ? 0 : -1}>
      <ResIcon r={r} size={small ? 24 : 34} />
      <span className="rname">{RES_NAME[r]}</span>
      <span className="rcount">{n}</span>
    </button>
  );
}
