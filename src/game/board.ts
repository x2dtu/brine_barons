import type { MapDef, IslandKind } from "./maps/types";

export const ROWS = 12;
export const COLS = 18;
export const ROW_LETTERS = "ABCDEFGHIJKL";

/** Square index: r * COLS + c (0-based row/column). */
export type Sq = number;
export type Dir = "N" | "E" | "S" | "W";
export const DIRS: Dir[] = ["N", "E", "S", "W"];
const DELTA: Record<Dir, [number, number]> = { N: [-1, 0], E: [0, 1], S: [1, 0], W: [0, -1] };

export const sq = (r: number, c: number): Sq => r * COLS + c;
export const rowOf = (s: Sq) => Math.floor(s / COLS);
export const colOf = (s: Sq) => s % COLS;
export const inBounds = (r: number, c: number) => r >= 0 && r < ROWS && c >= 0 && c < COLS;
export const label = (s: Sq) => `${ROW_LETTERS[rowOf(s)]}${colOf(s) + 1}`;

export function parseLabel(text: string): Sq | null {
  const m = /^([A-La-l])(\d{1,2})$/.exec(text.trim());
  if (!m) return null;
  const r = ROW_LETTERS.indexOf(m[1].toUpperCase());
  const c = Number(m[2]) - 1;
  return inBounds(r, c) ? sq(r, c) : null;
}

export function step(s: Sq, d: Dir): Sq | null {
  const [dr, dc] = DELTA[d];
  const r = rowOf(s) + dr, c = colOf(s) + dc;
  return inBounds(r, c) ? sq(r, c) : null;
}

export function neighbors(s: Sq): Sq[] {
  return DIRS.map((d) => step(s, d)).filter((x): x is Sq => x !== null);
}

export type CellKind = "water" | "port" | "land" | "rock";

export interface Island {
  key: string;
  name: string;
  kind: IslandKind;
  skulls: number;
  squares: Sq[];
  ports: Sq[];
}

export interface Board {
  id: string;
  name: string;
  kind: CellKind[];
  /** Island key for land and port squares. */
  islandAt: (string | null)[];
  islands: Record<string, Island>;
  /** Edge keys "a/b" (a < b) blocked by a land barrier. */
  barriers: Set<string>;
  barrierList: [Sq, Sq][];
}

const edgeKey = (a: Sq, b: Sq) => (a < b ? `${a}/${b}` : `${b}/${a}`);

export const isSea = (b: Board, s: Sq) => b.kind[s] === "water" || b.kind[s] === "port";

/** Can a ship move directly between two orthogonally adjacent squares (ignoring ships)? */
export function canPass(b: Board, from: Sq, to: Sq): boolean {
  return isSea(b, from) && isSea(b, to) && !b.barriers.has(edgeKey(from, to));
}

/** Not separated by a land barrier (both may be sea squares or one may be land). */
export function openEdge(b: Board, x: Sq, y: Sq): boolean {
  return !b.barriers.has(edgeKey(x, y));
}

/** Sides of a port that touch passable water. */
export function portEntries(b: Board, p: Sq): Dir[] {
  return DIRS.filter((d) => {
    const n = step(p, d);
    return n !== null && canPass(b, p, n);
  });
}

export function compileMap(def: MapDef): Board {
  const problems: string[] = [];
  if (def.grid.length !== ROWS) problems.push(`grid has ${def.grid.length} rows, expected ${ROWS}`);
  const kind: CellKind[] = new Array(ROWS * COLS).fill("water");
  const islandAt: (string | null)[] = new Array(ROWS * COLS).fill(null);
  const islands: Record<string, Island> = {};
  for (const [key, spec] of Object.entries(def.islands)) {
    if (!/^[a-z]$/.test(key)) problems.push(`island key "${key}" must be one lowercase letter`);
    islands[key] = {
      key, name: spec.name, kind: spec.kind,
      skulls: spec.kind === "resource" ? spec.skulls ?? 1 : 0,
      squares: [], ports: [],
    };
  }
  def.grid.forEach((row, r) => {
    if (row.length !== COLS) problems.push(`row ${ROW_LETTERS[r]} has ${row.length} columns, expected ${COLS}`);
    for (let c = 0; c < Math.min(COLS, row.length); c++) {
      const ch = row[c], s = sq(r, c);
      if (ch === ".") continue;
      if (ch === "#") { kind[s] = "rock"; continue; }
      const key = ch.toLowerCase();
      const isl = islands[key];
      if (!isl) { problems.push(`${label(s)}: unknown island "${ch}"`); continue; }
      islandAt[s] = key;
      if (ch === key) { kind[s] = "land"; isl.squares.push(s); }
      else { kind[s] = "port"; isl.ports.push(s); }
    }
  });
  const barriers = new Set<string>();
  const barrierList: [Sq, Sq][] = [];
  for (const text of def.barriers) {
    const [x, y] = text.split("/").map(parseLabel);
    if (x == null || y == null || !neighbors(x).includes(y)) { problems.push(`bad barrier "${text}"`); continue; }
    barriers.add(edgeKey(x, y));
    barrierList.push([x, y]);
  }
  const board: Board = { id: def.id, name: def.name, kind, islandAt, islands, barriers, barrierList };
  for (const isl of Object.values(islands)) {
    if (!isl.squares.length) problems.push(`${isl.name} has no land squares`);
    if (!isl.ports.length) problems.push(`${isl.name} has no port`);
    for (const p of isl.ports) {
      if (!neighbors(p).some((n) => islandAt[n] === isl.key && kind[n] === "land")) problems.push(`${isl.name}: port ${label(p)} does not touch its island`);
      if (!portEntries(board, p).length) problems.push(`${isl.name}: port ${label(p)} cannot be entered`);
    }
  }
  // Every sea square must be reachable from every other.
  const seas = kind.map((_, s) => s).filter((s) => isSea(board, s));
  const seen = new Set<Sq>([seas[0]]);
  const queue = [seas[0]];
  while (queue.length) {
    const s = queue.shift()!;
    for (const n of neighbors(s)) if (!seen.has(n) && canPass(board, s, n)) { seen.add(n); queue.push(n); }
  }
  const cut = seas.filter((s) => !seen.has(s));
  if (cut.length) problems.push(`unreachable sea squares: ${cut.map(label).join(", ")}`);
  if (problems.length) throw new Error(`Map "${def.id}" is invalid:\n  ${problems.join("\n  ")}`);
  return board;
}
