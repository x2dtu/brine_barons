import type { Server, Socket } from "socket.io";
import { chooseAction } from "../game/ai";
import { actingPlayers, applyAction, clampSettings, createGame, MAX_PLAYERS, MIN_PLAYERS, viewFor } from "../game/engine";
import { BRIBE_MS, TRADE_MS } from "../game/rules";
import { playbackMs } from "../game/pacing";
import type { Action, GameSettings, GameState } from "../game/types";
import type { LobbyView, RoomUpdate } from "./protocol";

interface Seat {
  kind: "human" | "ai";
  name: string;
  /** Secret per-browser-tab session id for humans; never sent to other clients. */
  token?: string;
  /** A human seat temporarily played by the AI (the player disconnected). Cleared when they rejoin. */
  standIn?: boolean;
}

interface Room {
  code: string;
  hostToken: string;
  seats: Seat[];
  settings: GameSettings;
  game: GameState | null;
  gameSeats: Seat[];
  aiTimer: NodeJS.Timeout | null;
  waitTimer: NodeJS.Timeout | null;
  waitKey: string;
  deadline: number | null;
  deadlineSeat: number | null;
  /** seat -> turnCount: an AFK human whose current turn the AI finishes. */
  autoTurn: Map<number, number>;
  /** Log entries already counted toward client playback, and when clients should be caught up. */
  paced: number;
  playbackUntil: number;
  rev: number;
  lastActive: number;
}

const AI_NAMES = ["Bosun Bly", "Mad Marlow", "Salt Annie", "Captain Crag", "One-Eye Pell", "Gale Morrow", "Rusty Fenn"];
/** AI pause per action (ms) on top of waiting for clients to play back events. "Slow AI" pauses longer. */
const PACE = { normal: 350, slow: 900, pick: 900 };
/** A human who doesn't act on their turn in time has the AI finish that turn. */
const AFK_MS = 60_000;
const ROOM_TTL_MS = 60 * 60 * 1000;
const MAX_ROOMS = 300;
const MAX_ROOMS_PER_CONNECTION = 5;

const rooms = new Map<string, Room>();

function cleanName(raw: unknown): string {
  const s = typeof raw === "string" ? raw.replace(/[^\p{L}\p{N} _'.-]/gu, "").trim().slice(0, 20) : "";
  return s || "Captain";
}
const validToken = (t: unknown): t is string => typeof t === "string" && /^[A-Za-z0-9-]{16,64}$/.test(t);
const validCode = (c: unknown): c is string => typeof c === "string" && /^[A-Z]{4}$/.test(c);

function newCode(): string {
  const letters = "ABCDEFGHJKLMNPQRSTUVWXYZ";
  for (;;) {
    let c = "";
    for (let i = 0; i < 4; i++) c += letters[Math.floor(Math.random() * letters.length)];
    if (!rooms.has(c)) return c;
  }
}

function aiName(room: Room): string {
  const used = new Set(room.seats.map((s) => s.name));
  return AI_NAMES.find((n) => !used.has(n)) ?? `Bot ${room.seats.length + 1}`;
}

const ACTION_TYPES = new Set([
  "pickIsland", "roll", "sail", "tableTrade", "pickTrade", "build", "stash", "attack", "threaten", "proposeTrade", "merchant", "dig", "respond",
  "counter", "bribe", "cancel", "treasure", "freeResource", "placeShip", "rollForShip", "acquireShip", "endTurn",
]);
function validAction(a: unknown): a is Action {
  return !!a && typeof a === "object" && ACTION_TYPES.has((a as { type?: unknown }).type as string);
}

const running = (g: GameState | null) => !!g && g.phase !== "over";

/** The automatic answer when a negotiation times out for player p (null: not a negotiation). */
function timeoutAction(g: GameState, p: number): Action | null {
  switch (g.pending?.kind) {
    case "trade": case "threat": case "bribeOffer": case "bribeWindow": return { type: "respond", answer: "reject" };
    case "tableTrade": return p === g.pending.from ? null : { type: "respond", answer: "reject" };
    default: return null;
  }
}

export function registerRooms(io: Server) {
  const roomSockets = (code: string) => io.in(code).fetchSockets();

  async function broadcast(room: Room, changed = true) {
    if (changed) room.rev++;
    room.lastActive = Date.now();
    schedule(room);
    const sockets = await roomSockets(room.code);
    const connected = new Set(sockets.map((s) => s.data.token as string));
    const autoSeats = room.game ? [...room.autoTurn.entries()].filter(([, t]) => t === room.game!.turnCount).map(([p]) => p) : [];
    for (const s of sockets) {
      const token = s.data.token as string;
      const seatIdx = room.seats.findIndex((x) => x.token === token);
      const gameIdx = room.gameSeats.findIndex((x) => x.token === token);
      const lobby: LobbyView = {
        code: room.code,
        seats: room.seats.map((x) => ({
          kind: x.kind, name: x.name,
          connected: x.kind === "ai" || (!!x.token && connected.has(x.token)),
          isHost: x.token === room.hostToken,
        })),
        settings: room.settings,
        you: seatIdx,
        isHost: token === room.hostToken,
      };
      const update: RoomUpdate = {
        lobby,
        game: room.game ? viewFor(room.game, gameIdx) : null,
        deadline: room.deadline ? Math.max(0, room.deadline - Date.now()) : null,
        deadlineSeat: room.deadlineSeat,
        autoSeats,
        rev: room.rev,
      };
      s.emit("room:update", update);
    }
  }

  function clearTimers(room: Room) {
    if (room.aiTimer) clearTimeout(room.aiTimer);
    if (room.waitTimer) clearTimeout(room.waitTimer);
    room.aiTimer = room.waitTimer = null;
    room.waitKey = "";
    room.deadline = room.deadlineSeat = null;
  }

  /** Is this seat played by the AI right now? */
  const aiPlays = (room: Room, g: GameState, p: number) =>
    g.players[p].kind === "ai" || room.autoTurn.get(p) === g.turnCount;

  function act(room: Room, g: GameState, p: number, action: Action | null, why: string) {
    if (!action) return;
    try {
      const err = applyAction(g, p, action);
      if (err) console.error(`[room ${room.code}] ${why} error: ${err} (${action.type})`);
    } catch (e) {
      console.error(`[room ${room.code}] ${why} crashed`, e);
    }
  }

  /** Let AI seats act, and run the negotiation / AFK timers for humans. */
  function schedule(room: Room) {
    const g = room.game;
    if (!g || !running(g)) return clearTimers(room);
    const acting = actingPlayers(g);
    if (!acting.length) return;
    // Clients play new events back one at a time; AI moves and timers wait for that.
    if (room.paced < g.log.length) {
      // Capped, so a burst of quick actions (or clients skipping playback) can't stall the AI for long.
      const until = Math.max(room.playbackUntil, Date.now()) + playbackMs(g.log.slice(room.paced), room.settings.slowAi);
      room.playbackUntil = Math.min(until, Date.now() + 12_000);
      room.paced = g.log.length;
    }
    const playback = Math.max(0, room.playbackUntil - Date.now());
    if (acting.some((p) => aiPlays(room, g, p)) && !room.aiTimer) {
      const delay = playback + (g.phase === "pick" ? PACE.pick : room.settings.slowAi ? PACE.slow : PACE.normal);
      room.aiTimer = setTimeout(() => {
        room.aiTimer = null;
        if (room.game !== g || !running(g)) return;
        const now = actingPlayers(g).find((p) => aiPlays(room, g, p));
        if (now === undefined) return;
        let action = chooseAction(viewFor(g, now));
        // Safety net: an AI that can't decide declines (or ends its turn).
        if (!action) action = g.pending ? timeoutAction(g, now) ?? { type: "cancel" } : { type: "endTurn" };
        act(room, g, now, action, "AI");
        void broadcast(room);
      }, delay);
    }
    // One timer for the humans being waited on: negotiations time out to "no"; otherwise AFK hands over to the AI.
    const humans = acting.filter((p) => !aiPlays(room, g, p));
    const pend = g.pending;
    const key = !humans.length ? ""
      : pend?.kind === "tableTrade" ? `table|${pend.started}|${humans.includes(pend.from) ? "pick" : "answers"}`
      : `${humans[0]}|${g.log.length}|${pend?.kind ?? ""}`;
    if (key === room.waitKey) return;
    if (room.waitTimer) clearTimeout(room.waitTimer);
    room.waitTimer = null;
    room.deadline = room.deadlineSeat = null;
    room.waitKey = key;
    if (!humans.length) return;
    const negotiation = timeoutAction(g, humans[0]);
    const ms = negotiation ? (pend!.kind.startsWith("bribe") ? BRIBE_MS : TRADE_MS) : AFK_MS;
    room.deadline = Date.now() + playback + ms;
    room.deadlineSeat = humans[0];
    room.waitTimer = setTimeout(() => {
      room.waitTimer = null;
      room.waitKey = "";
      room.deadline = room.deadlineSeat = null;
      if (room.game !== g || !running(g)) return;
      for (const human of actingPlayers(g).filter((p) => !aiPlays(room, g, p))) {
        if (!humans.includes(human)) continue;
        const t = timeoutAction(g, human);
        if (t) act(room, g, human, t, "timeout");
        else if (g.phase === "pick" || g.pending) act(room, g, human, chooseAction(viewFor(g, human)), "AFK");
        else room.autoTurn.set(human, g.turnCount); // the AI finishes this turn
      }
      void broadcast(room);
    }, playback + ms);
  }

  setInterval(() => {
    const now = Date.now();
    for (const [code, room] of rooms) {
      if (now - room.lastActive > ROOM_TTL_MS) {
        clearTimers(room);
        rooms.delete(code);
      }
    }
  }, 5 * 60 * 1000).unref();

  io.on("connection", (socket: Socket) => {
    const reply = (ack: unknown, payload: object) => {
      if (typeof ack === "function") ack(payload);
    };
    const current = (): Room | null => {
      const code = socket.data.code as string | undefined;
      return code ? (rooms.get(code) ?? null) : null;
    };
    const isHost = (room: Room) => socket.data.token === room.hostToken;

    socket.on("room:create", (msg: { name?: unknown; token?: unknown }, ack) => {
      if (!validToken(msg?.token)) return reply(ack, { error: "Bad session." });
      const created = (socket.data.roomsCreated as number | undefined) ?? 0;
      if (created >= MAX_ROOMS_PER_CONNECTION) return reply(ack, { error: "You've created too many rooms. Reload to try again." });
      if (rooms.size >= MAX_ROOMS) return reply(ack, { error: "The server is full right now. Try again later." });
      socket.data.roomsCreated = created + 1;
      const code = newCode();
      rooms.set(code, {
        code, hostToken: msg.token,
        seats: [{ kind: "human", name: cleanName(msg.name), token: msg.token }],
        settings: clampSettings({}),
        game: null, gameSeats: [],
        aiTimer: null, waitTimer: null, waitKey: "", deadline: null, deadlineSeat: null,
        autoTurn: new Map(), paced: 0, playbackUntil: 0, rev: 0, lastActive: Date.now(),
      });
      reply(ack, { code });
    });

    socket.on("room:join", async (msg: { code?: unknown; name?: unknown; token?: unknown }, ack) => {
      const code = typeof msg?.code === "string" ? msg.code.toUpperCase() : "";
      if (!validCode(code) || !validToken(msg?.token)) return reply(ack, { error: "Bad room code." });
      const room = rooms.get(code);
      if (!room) return reply(ack, { error: "That room doesn't exist (it may have expired)." });
      const token = msg.token;
      const existing = room.seats.find((s) => s.token === token);
      const inGame = room.gameSeats.some((s) => s.token === token);
      if (!existing && !inGame) {
        if (running(room.game)) {
          // Mid-game: spectator.
        } else if (room.seats.length >= MAX_PLAYERS) {
          return reply(ack, { error: "Room is full." });
        } else {
          room.seats.push({ kind: "human", name: cleanName(msg.name), token });
        }
      }
      const gi = room.gameSeats.findIndex((s) => s.token === token && s.standIn);
      if (gi >= 0 && room.game) {
        room.gameSeats[gi].standIn = false;
        room.game.players[gi].kind = "human";
      }
      if (socket.data.code && socket.data.code !== code) await socket.leave(socket.data.code);
      socket.data.code = code;
      socket.data.token = token;
      await socket.join(code);
      reply(ack, { ok: true });
      void broadcast(room);
    });

    // Host: let the AI play for a disconnected player until they come back.
    socket.on("room:standIn", async (seat: unknown) => {
      const room = current();
      if (!room || !isHost(room) || !room.game || !running(room.game) || !Number.isInteger(seat)) return;
      const idx = seat as number;
      const s = room.gameSeats[idx];
      if (!s || s.kind !== "human" || s.standIn || s.token === room.hostToken) return;
      const online = new Set((await roomSockets(room.code)).map((x) => x.data.token as string));
      if (s.token && online.has(s.token)) return;
      s.standIn = true;
      room.game.players[idx].kind = "ai";
      void broadcast(room);
    });

    socket.on("room:addAi", () => {
      const room = current();
      if (!room || !isHost(room) || room.seats.length >= MAX_PLAYERS || running(room.game)) return;
      room.seats.push({ kind: "ai", name: aiName(room) });
      void broadcast(room);
    });

    socket.on("room:removeSeat", (seat: unknown) => {
      const room = current();
      if (!room || !isHost(room) || !Number.isInteger(seat) || running(room.game)) return;
      const s = room.seats[seat as number];
      if (!s || s.token === room.hostToken) return;
      room.seats.splice(seat as number, 1);
      void broadcast(room);
    });

    socket.on("room:settings", (settings: unknown) => {
      const room = current();
      if (!room || !isHost(room) || !settings || typeof settings !== "object") return;
      const next = clampSettings({ ...room.settings, ...(settings as Partial<GameSettings>) });
      room.settings = running(room.game) ? { ...room.settings, slowAi: next.slowAi } : next;
      if (room.game) room.game.settings.slowAi = room.settings.slowAi;
      void broadcast(room);
    });

    function startGame(room: Room, seats: Seat[]) {
      clearTimers(room);
      room.gameSeats = seats.map((s) => ({ ...s }));
      room.autoTurn = new Map();
      room.paced = 0;
      room.playbackUntil = 0;
      room.game = createGame(
        room.gameSeats.map((s) => ({ name: s.name, kind: s.kind === "human" && !s.standIn ? "human" : "ai" })),
        { ...room.settings },
        Math.floor(Math.random() * 2 ** 32),
      );
      void broadcast(room);
    }

    socket.on("room:start", (_: unknown, ack) => {
      const room = current();
      if (!room || !isHost(room)) return reply(ack, { error: "Only the host can start." });
      if (room.seats.length < MIN_PLAYERS) return reply(ack, { error: `Need at least ${MIN_PLAYERS} players.` });
      if (running(room.game)) return reply(ack, { error: "A game is already running." });
      reply(ack, { ok: true });
      startGame(room, room.seats.map((s) => ({ ...s, standIn: false })));
    });

    socket.on("room:rematch", async (_: unknown, ack) => {
      const room = current();
      if (!room || !isHost(room)) return reply(ack, { error: "Only the host can start a rematch." });
      if (!room.game || room.game.phase !== "over") return reply(ack, { error: "The game isn't over yet." });
      const online = new Set((await roomSockets(room.code)).map((x) => x.data.token as string));
      reply(ack, { ok: true });
      startGame(room, room.gameSeats.map((s) => ({ ...s, standIn: !!s.standIn && !!s.token && !online.has(s.token) })));
    });

    socket.on("room:abort", () => {
      const room = current();
      if (!room || !isHost(room) || !room.game) return;
      clearTimers(room);
      room.game = null;
      room.gameSeats = [];
      void broadcast(room);
    });

    socket.on("game:action", (action: unknown, ack) => {
      const room = current();
      if (!room?.game) return reply(ack, { error: "No game running." });
      const idx = room.gameSeats.findIndex((s) => s.kind === "human" && s.token === socket.data.token);
      if (idx < 0) return reply(ack, { error: "You're spectating this game." });
      if (!validAction(action)) return reply(ack, { error: "Bad action." });
      let err: string | null;
      try {
        err = applyAction(room.game, idx, action);
      } catch (e) {
        console.error(`[room ${room.code}] action crashed`, e);
        err = "That didn't work.";
      }
      if (err) return reply(ack, { error: err });
      // Acting again takes the turn back from the AFK stand-in.
      room.autoTurn.delete(idx);
      room.rev++;
      reply(ack, { ok: true, rev: room.rev });
      void broadcast(room, false);
    });

    socket.on("disconnect", () => {
      const room = current();
      if (room) void broadcast(room, false);
    });
  });
}
