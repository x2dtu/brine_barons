import type { GameSettings, GameView } from "../game/types";

export interface LobbySeat {
  kind: "human" | "ai";
  name: string;
  connected: boolean;
  isHost: boolean;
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
  game: GameView | null;
  /** Ms until the current choice is made automatically (negotiation timeout or AFK), if a timer runs. */
  deadline: number | null;
  /** Seat the deadline applies to. */
  deadlineSeat: number | null;
  /** Seats currently played by the AI for an away human. */
  autoSeats: number[];
  rev: number;
}
