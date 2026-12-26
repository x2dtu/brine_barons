import type { MapDef } from "./types";
import { BRINE_REACH } from "./brineReach";

/** Rules-test map: The Brine Reach plus land barriers, so barrier rules stay covered. Not offered in the lobby. */
export const TEST_BARRIERS: MapDef = {
  ...BRINE_REACH,
  id: "test-barriers",
  name: "Barrier test map",
  barriers: ["B5/B6", "C5/C6", "F6/G6", "F7/G7"],
};
