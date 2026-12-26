// Playback pacing shared by the client (event-by-event animation) and the server (AI and timers wait for it).
import type { LogEntry } from "./types";

export const SAIL_STEP_MS = 190;

/** How long the client dwells on a log entry before playing the next one. */
export function entryMs(e: LogEntry, slow: boolean): number {
  const fx = e.fx;
  if (e.only || fx?.drawn) return 0; // private lines (your draws) just appear
  const k = slow ? 1.6 : 1;
  if (fx?.embargo) return 1900 * k;
  if (fx?.moves?.length && !fx.card && !fx.battle) {
    const n = fx.moves.reduce((t, m) => t + Math.min(m.n, 8), 0);
    return Math.max(fx.deal ? 1700 : 0, 600 + 170 * n + 250 * (fx.moves.length - 1)) * k;
  }
  if (fx?.deal) return 1500 * k;
  if (fx?.draw) return (550 + 200 * Math.min(fx.draw.n, 6)) * k;
  if (fx?.infamy) return 1100 * k;
  if (fx?.path) return 250 + SAIL_STEP_MS * (fx.path.length - 1);
  if (fx?.battle) return 2300 * k;
  if (fx?.card) return 2800 * k;
  if (fx?.roll) return 1300 * k;
  if (fx?.sunk) return 1500 * k;
  if (fx?.storm) return 1300 * k;
  if (fx?.flag) return 1100 * k;
  if (e.kind === "turn") return 650 * k;
  if (e.kind === "win") return 800;
  return 420 * k;
}

export const playbackMs = (entries: LogEntry[], slow: boolean) => entries.reduce((t, e) => t + entryMs(e, slow), 0);
