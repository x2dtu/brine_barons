// Smoke test against a running server: three "human" socket clients (driven by the AI) plus one AI seat
// play a full game. Asserts hidden information stays hidden, non-hosts can't start, and the game ends.
// Usage: PORT=3002 npm start (in another terminal), then: npm run e2e [-- url]
import { randomUUID } from "node:crypto";
import { io, type Socket } from "socket.io-client";
import { chooseAction } from "../src/game/ai";
import { pendingActors } from "../src/game/engine";
import type { GameView } from "../src/game/types";
import type { RoomUpdate } from "../src/server/protocol";

const url = process.argv.slice(2).find((a) => !a.startsWith("--")) ?? "http://127.0.0.1:3002";
const ack = <T>(s: Socket, ev: string, payload?: unknown) => new Promise<T>((r) => s.emit(ev, payload, r));
const fail = (msg: string) => {
  console.error("FAIL:", msg);
  process.exit(1);
};
const acting = (g: GameView): number[] =>
  g.phase === "over" ? [] : g.phase === "pick" ? [g.pick.order[g.pick.idx]] : g.pending ? pendingActors(g.pending) : [g.turn.player];

async function main() {
  const names = ["Anne", "Bart", "Cora"];
  const clients = names.map(() => io(url));
  const tokens = names.map(() => randomUUID());
  const { code } = await ack<{ code: string }>(clients[0], "room:create", { name: names[0], token: tokens[0] });
  console.log("room", code);
  for (let i = 0; i < clients.length; i++) await ack(clients[i], "room:join", { code, name: names[i], token: tokens[i] });
  // Pass-and-play: Cora's device also seats Dana.
  clients[2].emit("room:addLocal", "Dana");
  clients[0].emit("room:addAi");
  clients[0].emit("room:settings", { slowAi: false, winTarget: 7 });
  const denied = await ack<{ error?: string }>(clients[1], "room:start");
  if (!denied.error) fail("a guest was allowed to start");

  let rejected = 0, updates = 0, privateSeen = 0, sharedSeen = 0;
  const done = new Promise<RoomUpdate>((resolve) => {
    clients.forEach((s, ci) => {
      let busy = false;
      let latest: RoomUpdate | null = null;
      const tryAct = async () => {
        const pub = latest?.game;
        if (!pub || busy) return;
        // A device with several seats acts for whichever of them the game is waiting on, using that seat's view.
        const seats = latest!.local?.seats ?? [pub.you];
        const seat = acting(pub).find((p) => seats.includes(p));
        if (seat === undefined) return;
        const g = latest!.local ? latest!.local.views[seat] : pub;
        busy = true;
        let rev = latest!.rev + 1;
        const action = chooseAction(g);
        if (action) {
          const res = await ack<{ error?: string; rev?: number }>(s, "game:action", latest!.local ? { action, seat } : action);
          if (res.rev) rev = res.rev;
          if (res.error) {
            rejected++;
            console.warn(`  ${names[ci]}: rejected ${action.type}: ${res.error}`);
          }
        }
        // Wait for the update that includes our action (or any newer one) before acting again.
        const t0 = Date.now();
        while (latest && latest.rev < rev && Date.now() - t0 < 3000) await new Promise((r) => setTimeout(r, 20));
        busy = false;
        void tryAct();
      };
      let lastSeen = Date.now();
      setInterval(() => {
        const g = latest?.game;
        if (g && ci === 0 && Date.now() - lastSeen > 20_000) {
          console.log(`  [watchdog] idle 20s: acting=${acting(g)} pending=${JSON.stringify(g.pending)?.slice(0, 300)} last="${g.log.at(-1)?.text}"`);
          lastSeen = Date.now();
        }
      }, 5000).unref();
      s.on("room:update", (u: RoomUpdate) => {
        lastSeen = Date.now();
        const g = u.game;
        if (!g) return;
        if (!latest || u.rev >= latest.rev) latest = u;
        updates++;
        const raw = JSON.stringify(g);
        if (raw.includes('"rng"') || raw.includes('"deck"') || raw.includes('"script"')) fail("server-only state leaked to a client");
        if (u.local) {
          // Shared device: the public view hides every hand; each seat's view shows only that seat's hand.
          sharedSeen++;
          if (g.you !== -1 || g.players.some((p) => p.hand)) fail(`${names[ci]}'s shared public view shows a hand`);
          for (const seat of u.local.seats) {
            const lv = u.local.views[seat];
            lv.players.forEach((p, i) => { if ((i === seat) !== !!p.hand) fail(`${names[ci]} seat ${seat} view has the wrong hands`); });
          }
        } else {
          g.players.forEach((p, i) => { if (i !== g.you && p.hand) fail(`${names[ci]} saw ${p.name}'s hand`); });
          if (!g.players[g.you].hand) fail(`${names[ci]} can't see their own hand`);
        }
        for (const e of g.log) if (e.text.startsWith("You drew") && e.who !== g.you) fail(`${names[ci]} saw someone else's draw`);
        if (g.log.some((e) => e.text.startsWith("You drew"))) privateSeen++;
        if (g.phase === "over") return resolve(u);
        void tryAct();
      });
    });
  });

  const start = await ack<{ error?: string }>(clients[0], "room:start");
  if (start.error) fail(`start failed: ${start.error}`);
  const timeout = new Promise<never>((_, rej) => setTimeout(() => rej(new Error("game did not finish in 8 minutes")), 8 * 60_000));
  const final = await Promise.race([done, timeout]);
  const g = final.game!;
  console.log(`final: ${g.players.map((p) => `${p.name} ${p.score}`).join(", ")}; winner ${g.players[g.winner!].name} after ${g.turnCount} turns`);
  if (rejected) fail(`${rejected} actions rejected`);
  if (!privateSeen) fail("never saw a private draw line");
  if (!sharedSeen) fail("the shared device never got pass-and-play views");
  if (g.players.length !== 5) fail(`expected 5 players, got ${g.players.length}`);
  console.log(`OK: ${updates} updates checked for leaks, game finished.`);
  for (const c of clients) c.close();
  process.exit(0);
}

main().catch((e) => fail(String(e)));
