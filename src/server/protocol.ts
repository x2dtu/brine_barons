import type { GameSettings, GameView } from "../game/types";

export interface LobbySeat {
  kind: "human" | "ai";
  name: string;
  connected: boolean;
  isHost: boolean;
  /** This seat belongs to your device (pass-and-play). */
  yours: boolean;
}

export interface LobbyView {
  code: string;
  seats: LobbySeat[];
  settings: GameSettings;
  you: number;
  isHost: boolean;
}

export interface RoomUpdate {
  lobby: LobbyView;
  /** Your view of the game. With several seats on this device it's the public view (no private info). */
  game: GameView | null;
  /** Pass-and-play: game seats on this device and each one's private view. */
  local?: { seats: number[]; views: Record<number, GameView> };
  /** Ms until the current choice is made automatically (negotiation timeout or AFK), if a timer runs. */
  deadline: number | null;
  /** Seat the deadline applies to. */
  deadlineSeat: number | null;
  /** Seats currently played by the AI for an away human. */
  autoSeats: number[];
  rev: number;
}
