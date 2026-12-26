import type { Hand, Item, Ship, Target, GameState } from "./types";

/**
 * Numbers and costs of the base game. Stage 2 variants can supply a different RuleSet
 * (see RULESETS) without touching the engine.
 */
export interface RuleSet {
  id: string;
  maxShips: number;
  maxLives: number;
  maxCannons: number;
  maxMasts: number;
  startCards: number;
  /** Gold per Infamy card when stashing loot. */
  stashGold: number;
  /** Gold a shipless captain pays for a new ship. */
  shiplessGold: number;
  costs: Record<Item, Partial<Hand>>;
  digSites: (players: number) => number;
  hooks: RuleHooks;
}

/** Extension points for rule changes. Each is optional; the base game uses none. */
export interface RuleHooks {
  /** Extra attack score for `ship` attacking `target`. */
  attackBonus?: (s: GameState, ship: Ship, target: Target) => number;
  /** Extra defense score for the defender of `target`. */
  defenseBonus?: (s: GameState, attacker: Ship, target: Target) => number;
  /** Resource cards drawn at turn start (default: one per producing island). */
  income?: (s: GameState, player: number, base: number) => number;
  /** Extra sailing spaces after the die roll. */
  sailBonus?: (s: GameState, player: number, roll: number) => number;
}

export const BASE_RULES: RuleSet = {
  id: "base",
  maxShips: 3,
  maxLives: 3,
  maxCannons: 2,
  maxMasts: 2,
  startCards: 3,
  stashGold: 5,
  shiplessGold: 5,
  costs: {
    ship: { wood: 2, iron: 1, gold: 2 },
    cannon: { iron: 2, rum: 1, gold: 1 },
    mast: { wood: 1, rum: 2 },
    life: { wood: 1, iron: 1, rum: 1, gold: 1 },
  },
  digSites: (n) => (n >= 5 ? 4 : 3),
  hooks: {},
};

export const RULESETS: Record<string, RuleSet> = { base: BASE_RULES };

export const TRADE_MS = 45_000;
export const BRIBE_MS = 15_000;
export const MAX_COUNTERS = 4;
export const MAX_BRIBES = 5;

export const PLAYER_COLORS = ["#d64545", "#3b7dd8", "#e0a526", "#3fa34d", "#9b59b6", "#e07b39"];
export const COLOR_NAMES = ["Red", "Blue", "Gold", "Green", "Purple", "Orange"];
