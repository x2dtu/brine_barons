/**
 * Map data format. Maps are plain data so new ones can be added without engine changes.
 *
 * `grid` has one string per row (A, B, C ...), one character per column (1, 2, 3 ...):
 *   .          open water
 *   #          plain island (no port, blocks movement)
 *   lowercase  land square of the island with that key
 *   UPPERCASE  port square (water, ship can dock) of the island with that key
 * A port can be entered from every side that touches open water (not land, not a barrier).
 *
 * `barriers` lists land barriers: thin strips on the edge between two orthogonally
 * adjacent squares, written "B5/B6" (vertical strip) or "F6/G6" (horizontal strip).
 */
export type IslandKind = "resource" | "merchant";

export interface IslandSpec {
  name: string;
  kind: IslandKind;
  /** Strength for resource islands (1 = starting island). */
  skulls?: number;
}

export interface MapDef {
  id: string;
  name: string;
  grid: string[];
  islands: Record<string, IslandSpec>;
  barriers: string[];
}
