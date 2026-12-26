"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import type { Sq } from "../../../src/game/board";
import { entryMs, SAIL_STEP_MS } from "../../../src/game/pacing";
import type { GameView, LogEntry, Snap } from "../../../src/game/types";

export interface Playback {
  /** Log number of the last entry shown. */
  shown: number;
  caughtUp: boolean;
  /** Caught up and the last entry's animation has finished: safe to ask the player things. */
  settled: boolean;
  /** The entry on screen right now (while its animation runs), for the spotlight. */
  current: LogEntry | null;
  /** Board state to draw. */
  display: Snap;
  /** A ship mid-sail: where to draw it. */
  sailing: { ship: number; sq: Sq } | null;
  skip: () => void;
}

const quick = (e: LogEntry, me: number) => e.who === me && !e.fx?.roll && !e.fx?.card && !e.fx?.battle;

/** Plays new log entries one at a time, showing the board as it was after each. */
export function usePlayback(v: GameView): Playback {
  const log = v.log;
  const me = v.you;
  const slow = v.settings.slowAi;
  const latest = log.length ? log[log.length - 1].n : -1;
  const [shown, setShown] = useState(latest);
  const [settledAt, setSettledAt] = useState<number | null>(latest);
  const [step, setStep] = useState(0);
  const shownAt = useRef(Date.now());
  const dwellOf = (e: LogEntry | undefined) => (e ? entryMs(e, slow) * (quick(e, me) ? 0.6 : 1) : 0);

  useEffect(() => { shownAt.current = Date.now(); setStep(0); }, [shown]);

  // Advance through the backlog.
  useEffect(() => {
    if (shown >= latest) {
      if (shown > latest) setShown(latest);
      return;
    }
    const next = log.find((e) => e.n > shown);
    if (!next || !next.snap) return setShown(latest); // too far behind: jump to now
    const cur = log.find((e) => e.n === shown);
    const backlog = log.filter((e) => e.n > shown).length;
    const dwell = dwellOf(cur) * (backlog > 25 ? 0.3 : backlog > 12 ? 0.6 : 1);
    const t = setTimeout(() => setShown(next.n), Math.max(0, dwell - (Date.now() - shownAt.current)));
    return () => clearTimeout(t);
  }, [shown, latest, log, slow]); // eslint-disable-line react-hooks/exhaustive-deps

  // Settle once the last entry's animation has had its time.
  useEffect(() => {
    if (shown < latest) return setSettledAt(null);
    if (settledAt === shown) return;
    const cur = log.find((e) => e.n === shown);
    const t = setTimeout(() => setSettledAt(shown), Math.max(0, dwellOf(cur) - (Date.now() - shownAt.current)));
    return () => clearTimeout(t);
  }, [shown, latest]); // eslint-disable-line react-hooks/exhaustive-deps

  const current = useMemo(() => (settledAt === shown ? null : log.find((e) => e.n === shown) ?? null), [log, shown, settledAt]);

  // Step a sailing ship along its path.
  const path = current?.fx?.path;
  useEffect(() => {
    if (!path || step >= path.length - 1) return;
    const t = setTimeout(() => setStep((k) => k + 1), step === 0 ? 60 : SAIL_STEP_MS);
    return () => clearTimeout(t);
  }, [path, step]);

  const caughtUp = shown >= latest;
  const live: Snap = { ships: v.ships, owners: v.owners, storm: v.storm, digs: v.digs, players: v.players, turn: v.turn.player };
  const snap = caughtUp ? null : log.find((e) => e.n === shown)?.snap;
  return {
    shown,
    caughtUp,
    settled: caughtUp && settledAt === shown,
    current,
    display: snap ?? live,
    sailing: path && current?.fx?.ship !== undefined ? { ship: current.fx.ship, sq: path[Math.min(step, path.length - 1)] } : null,
    skip: () => { setShown(latest); setSettledAt(latest); },
  };
}
