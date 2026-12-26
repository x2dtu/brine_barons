import type { MapDef } from "./types";

/** The default map. Rotationally symmetric so every seat gets a comparable start. */
export const BRINE_REACH: MapDef = {
  id: "brine-reach",
  name: "The Brine Reach",
  grid: [
    "......bbb.........", // A
    ".aa...bBb......cc.", // B
    ".aA........hh..Cc.", // C
    "....gG..#..Hh.....", // D
    "pp..gg.kk.#..nnN..", // E
    "pP.....kK....Nnn..", // F
    "..mmM....Ll.....Qq", // G
    "..Mmm..#.ll.ii..qq", // H
    ".....jJ..#..Ii....", // I
    ".fF..jj........Dd.", // J
    ".ff......eEe...dd.", // K
    ".........eee......", // L
  ],
  islands: {
    a: { name: "Barnacle Key", kind: "resource", skulls: 1 },
    b: { name: "Driftwood Cay", kind: "resource", skulls: 1 },
    c: { name: "Saltmarsh Isle", kind: "resource", skulls: 1 },
    p: { name: "Gullhaven", kind: "resource", skulls: 1 },
    d: { name: "Tidewater Key", kind: "resource", skulls: 1 },
    e: { name: "Coral Hook", kind: "resource", skulls: 1 },
    f: { name: "Mangrove Cay", kind: "resource", skulls: 1 },
    q: { name: "Cutlass Point", kind: "resource", skulls: 1 },
    g: { name: "Rumrunner's Rest", kind: "resource", skulls: 2 },
    h: { name: "Ironjaw Isle", kind: "resource", skulls: 2 },
    i: { name: "Gallows Reef", kind: "resource", skulls: 2 },
    j: { name: "Blackwater Isle", kind: "resource", skulls: 2 },
    k: { name: "Skullcrown", kind: "resource", skulls: 3 },
    l: { name: "Dread Fang", kind: "resource", skulls: 3 },
    m: { name: "Barrelton Market", kind: "merchant" },
    n: { name: "Copperbell Market", kind: "merchant" },
  },
  barriers: [],
};
