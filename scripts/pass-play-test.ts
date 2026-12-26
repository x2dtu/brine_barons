// Pass-and-play table trades in a real browser, with positions set up by hand (needs `npx next build` first).
// Ann and Bea share a device with 2 AIs. Checks the screen never blinks between the offer and Ann's answer board:
//  1. Ann at a market (everyone can answer): offer -> pass to Bea -> pass back to Ann -> Ann's board.
//  2. Only AIs can answer: Ann's board stays up the whole time.
// Usage: npm run test:pass-play
import { createServer } from "node:http";
import next from "next";
import { Server } from "socket.io";
import { chromium } from "playwright-core";
import { registerRooms } from "../src/server/rooms";
import { parseLabel } from "../src/game/board";

(async () => {
  const app = next({ dev: false, hostname: "127.0.0.1", port: 3011 });
  await app.prepare();
  const handle = app.getRequestHandler();
  const http = createServer((q, r) => handle(q, r));
  const io = new Server(http, { maxHttpBufferSize: 16 * 1024 });
  const ctl = registerRooms(io);
  await new Promise<void>((r) => http.listen(3011, "127.0.0.1", r));

  const browser = await chromium.launch({ channel: "chrome" });
  let failed = 0;
  async function run(aiOnly: boolean): Promise<string[]> {
  const page = await browser.newPage({ viewport: { width: 1440, height: 950 } });
  await page.goto("http://127.0.0.1:3011");
  await page.fill("input", "Ann");
  await page.click("text=Create a room");
  await page.waitForSelector("text=Add player on this device");
  await page.click("text=Add player on this device");
  await page.fill("li.add-local input", "Bea");
  await page.click("li.add-local >> text=Add");
  await page.click("text=Add AI captain"); await page.click("text=Add AI captain");
  await page.locator("label.check", { hasText: "Slow AI" }).locator("input").click();
  await page.click("text=Set sail");
  await page.waitForSelector("svg.board-svg");
  const [code, room] = [...ctl.rooms.entries()].at(-1)!;
  const g = room.game!;
  // Skip setup: put everyone somewhere, Ann at the market, Ann to move.
  for (const k of Object.keys(g.owners)) g.owners[k] = null;
  g.phase = "play";
  g.ships = [
    { id: 1, owner: 0, sq: parseLabel(aiOnly ? "J11" : "H3")!, lives: 3, cannons: 0, masts: 0 },
    { id: 2, owner: 1, sq: parseLabel(aiOnly ? "A1" : "J10")!, lives: 3, cannons: 0, masts: 0 },
    { id: 3, owner: 2, sq: parseLabel(aiOnly ? "J10" : "D12")!, lives: 3, cannons: 0, masts: 0 },
    { id: 4, owner: 3, sq: parseLabel(aiOnly ? "J12" : "A18")!, lives: 3, cannons: 0, masts: 0 },
  ];
  g.nextShipId = 5;
  g.players.forEach((p) => (p.hand = { wood: 2, iron: 2, rum: 2, gold: 2 }));
  g.turn = { player: 0, rolled: 3, pool: 0, mastLeft: { 1: 0 }, frozen: [], done: [], treaties: [], shipless: null, endNow: false };
  g.pending = null;
  ctl.broadcast(code);
  await page.waitForTimeout(1500);
  const ho = page.locator(".handoff");
  if (await ho.count()) await ho.locator("button").click();
  await page.waitForSelector("text=Offer to the table");
  await page.click("text=Offer to the table");
  await page.locator(".offer-grid .stepper").nth(4).locator("button").nth(1).click();
  await page.locator(".modal button", { hasText: "Send" }).click();
  const t0 = Date.now();
  const timeline: string[] = [];
  let last = "";
  while (Date.now() - t0 < 15_000) {
    const state = [
      (await page.locator(".table-answers").count()) ? "BOARD" : "",
      (await page.locator(".handoff").count()) ? `HANDOFF(${await page.locator(".handoff b").textContent()})` : "",
      (await page.locator(".hand").count()) ? "hand" : "nohand",
      (await page.locator(".modal:not(.handoff)").count()) ? `modal(${((await page.locator(".modal:not(.handoff) h2").first().textContent().catch(() => "")) ?? "").slice(0, 30)})` : "",
    ].filter(Boolean).join(" + ");
    if (state !== last) { timeline.push(`${String(Date.now() - t0).padStart(5)}ms  ${state}`); last = state; }
    const hb = page.locator(".handoff button");
    if (await hb.count()) await hb.click().catch(() => {});
    const decline = page.locator(".modal button", { hasText: "Decline" });
    if (await decline.count()) { timeline.push(`${String(Date.now() - t0).padStart(5)}ms  (Bea declines)`); await decline.click().catch(() => {}); }
    await page.waitForTimeout(40);
  }
    await page.close();
    return timeline;
  }
  const states = (t: string[]) => t.map((x) => x.replace(/^\s*\d+ms\s+/, ""));
  const a = states(await run(false));
  const want = ["HANDOFF(Bea) + nohand", "(Bea declines)", "HANDOFF(Ann) + nohand", "BOARD + hand + modal(Your offer to the table)"];
  const okA = JSON.stringify(a.slice(1)) === JSON.stringify(want);
  console.log(`  ${okA ? "✓" : "✗"} market table trade: pass to Bea, back to Ann, no blank screens${okA ? "" : ` (got: ${a.join(" | ")})`}`);
  const b = states(await run(true));
  const okB = b.length === 2 && b[1] === "BOARD + hand + modal(Your offer to the table)";
  console.log(`  ${okB ? "✓" : "✗"} AI-only table trade: Ann's board stays up${okB ? "" : ` (got: ${b.join(" | ")})`}`);
  failed = Number(!okA) + Number(!okB);
  await browser.close();
  process.exit(failed ? 1 : 0);
})();
