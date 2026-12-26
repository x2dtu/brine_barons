import type { MapDef } from "./types";
import { BRINE_REACH } from "./brineReach";

export const MAPS: Record<string, MapDef> = { [BRINE_REACH.id]: BRINE_REACH };
export const DEFAULT_MAP = BRINE_REACH.id;
export type { MapDef, IslandSpec, IslandKind } from "./types";
