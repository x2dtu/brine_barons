// Browser UI test against a running server, using the installed Google Chrome (no browser download).
// Plays a short game (5 Infamy) as the host against 2 AI captains through the real UI.
// Usage: PORT=3002 npm start (in another terminal), then: npm run ui-test [-- url] [--headed]
import { mkdirSync } from "node:fs";
import { chromium, devices, type Page } from "playwright-core";
import { boardFor } from "../src/game/engine";
import { COLS } from "../src/game/board";

const args = process.argv.slice(2);
const url = args.find((a) => !a.startsWith("--")) ?? "http://127.0.0.1:3002";
const headed = args.includes("--headed");
const OUT = "ui-test-output";
mkdirSync(OUT, { recursive: true });

const results: [string, boolean][] = [];
const check = (name: string, ok: boolean, detail = "") => {
  results.push([name, ok]);
  console.log(`  ${ok ? "✓" : "✗"} ${name}${!ok && detail ? ` (${detail})` : ""}`);
};
const shot = (page: Page, name: string) => page.screenshot({ path: `${OUT}/${name}.png` });
const cell = (page: Page, q: number) => page.locator("svg.board-svg > rect[style]").nth(q);

async function main() {
  const browser = await chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH, headless: !headed } : { channel: "chrome", headless: !headed });
  const errors: string[] = [];
  const page = await browser.newPage({ viewport: { width: 1440, height: 950 } });
  page.on("pageerror", (e) => errors.push(String(e)));
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));

  await page.goto(url);
  await page.fill("input", "Tester");
  await page.click("text=Create a room");
  await page.waitForSelector("text=Add AI captain");
  check("Slow AI is on by default", await page.locator("label.check", { hasText: "Slow AI" }).locator("input").isChecked());
  await page.click("text=Add AI captain");
  await page.click("text=Add AI captain");
  // The checkbox mirrors server state, so click and wait for the round trip.
  const slow = page.locator("label.check", { hasText: "Slow AI" }).locator("input");
  await slow.click();
  await page.waitForFunction(() => !(document.querySelector("label.check input") as HTMLInputElement).checked);
  await page.selectOption("select", "5");
  await shot(page, "1-lobby");
  await page.click("text=Set sail");
  await page.waitForSelector("svg.board-svg");
  check("board has 216 clickable squares", (await page.locator("svg.board-svg > rect[style]").count()) === 216);
  await shot(page, "2-pick");

  // Phone check: watch the same room on an iPhone-sized screen (as a spectator).
  {
    const phone = await browser.newContext({ ...devices["iPhone 13"] });
    const mp = await phone.newPage();
    mp.on("pageerror", (e) => errors.push(`phone: ${e}`));
    await mp.goto(page.url());
    await mp.fill("input", "Phone");
    await mp.click("text=Join room");
    await mp.waitForSelector("svg.board-svg");
    const vb = (await mp.locator("svg.board-svg").getAttribute("viewBox"))!.split(" ").map(Number);
    check("phone portrait: map is transposed (taller than wide)", vb[3] > vb[2], vb.join(" "));
    const w = (await mp.locator("svg.board-svg").boundingBox())!.width;
    check("phone portrait: map spans the screen", w > 360, String(w));
    await mp.waitForTimeout(1500);
    check("phone: event feed hidden on the board", !(await mp.locator(".feed").isVisible().catch(() => false)));
    await mp.screenshot({ path: `${OUT}/phone.png`, fullPage: true });
    await phone.close();
  }
  const board = boardFor("brine-reach");
  let inspected = false, pulsed = false;
  let picked = false, rolled = false, sailed = false, modals = 0, turns = 0, spotlights = 0, feed = false;
  const deadline = Date.now() + 8 * 60_000;
  const heights = new Set<string>();
  while (Date.now() < deadline) {
    if (await page.locator(".winner-box").count()) break;
    if (await page.locator(".spotlight").count()) { if (spotlights++ === 0) await shot(page, "3b-spotlight"); }
    if (await page.locator(".feed .fl").count()) feed = true;
    const pr = await page.locator(".prompt").boundingBox().catch(() => null);
    if (pr) heights.add(`${(await page.locator(".prompt").getAttribute("class"))?.includes("playing") ? "p" : "s"}${Math.round(pr.height)}`);
    const prompt = (await page.locator(".prompt").textContent()) ?? "";
    if (prompt.startsWith("Pick your starting island")) {
      // Click the land of the first one-skull island whose flag isn't planted (the server rejects taken ones).
      for (const isl of Object.values(board.islands)) {
        if (isl.kind !== "resource" || isl.skulls !== 1) continue;
        await cell(page, isl.squares[0]).click();
        await page.waitForTimeout(250);
        if (!((await page.locator(".prompt").textContent()) ?? "").startsWith("Pick your")) { picked = true; break; }
      }
      continue;
    }
    // Answer any modal: prefer the first enabled non-danger button.
    const modal = page.locator(".modal:not(.winner-box)");
    if (await modal.count()) {
      modals++;
      if (modals === 1) await shot(page, "4-modal");
      const btn = modal.locator("button:not([disabled])").first();
      await btn.click({ timeout: 1500 }).catch(() => {});
      await page.waitForTimeout(200);
      continue;
    }
    if (prompt.includes("Click a highlighted") || prompt.includes("Click the square")) {
      // Placement or a treasure square: click the first highlighted one, or any square for the storm.
      const marks = page.locator("svg.board-svg rect.mark");
      if (await marks.count()) {
        const box = await marks.first().boundingBox();
        if (box) await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
      } else await cell(page, 5 * COLS + 9).click();
      await page.waitForTimeout(300);
      continue;
    }
    const roll = page.locator("button", { hasText: "Roll the sailing die" });
    const shipRoll = page.locator("button", { hasText: "Roll for a ship" });
    if (await shipRoll.count()) { await shipRoll.click(); await page.waitForTimeout(300); continue; }
    if (await roll.count()) {
      if (!rolled) check("hand panel shows four resources", (await page.locator(".hand .rcard").count()) === 4);
      await roll.click();
      rolled = true;
      await page.waitForTimeout(300);
      continue;
    }
    const end = page.locator("button", { hasText: /^End turn/ });
    if (await end.count() && await end.isEnabled()) {
      // Turn controls stay visible during playback but only take input once it's done.
      if (await page.locator(".prompt.playing").count()) { await page.waitForTimeout(200); continue; }
      if (!sailed) {
        // Try to select one of our ships: click each ship square until a ship panel appears, then sail one step.
        for (let q = 0; q < 216 && !sailed; q++) {
          const tip = await cell(page, q).locator("title").textContent();
          if (!tip?.includes("Tester's ship")) continue;
          await cell(page, q).click();
          await page.waitForTimeout(200);
          const move = page.locator("svg.board-svg rect.mark");
          if (await move.count()) {
            await shot(page, "3-selected");
            const box = await move.first().boundingBox();
            if (box) await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
            await page.waitForTimeout(300);
            const tollModal = page.locator(".modal", { hasText: "Storm toll" });
            if (await tollModal.count()) await tollModal.locator("button", { hasText: "Cancel" }).click();
            else {
              sailed = true;
              // The ship panel must stay on screen through the playback of our own move (no flicker).
              let gaps = 0;
              let doubled = 0;
              for (let k = 0; k < 30; k++) {
                if (!(await page.locator(".ship-panel").count())) gaps++;
                if ((await page.locator(".ship-panel", { hasText: "Your ship" }).count()) > 1) doubled++;
                // Tapping our own ship mid-playback must not open the read-only view.
                if (k === 3 && (await page.locator(".prompt.playing").count())) {
                  const at = await page.evaluate(() => [...document.querySelectorAll("svg.board-svg > rect[style]")].findIndex((r) => r.querySelector("title")?.textContent?.includes("Tester's ship")));
                  if (at >= 0) await cell(page, at).click().catch(() => {});
                }
                await page.waitForTimeout(30);
              }
              check("never two panels for our own ship on our turn", doubled === 0, `${doubled} samples`);
              check("ship panel stays up while our own move plays back", gaps === 0, `missing in ${gaps}/30 samples`);
            }
          }
        }
      }
      if (!inspected) {
        for (let q = 0; q < 216 && !inspected; q++) {
          const tip = await cell(page, q).locator("title").textContent();
          if (!tip?.includes("ship") || tip.includes("Tester's ship")) continue;
          await cell(page, q).click();
          await page.waitForTimeout(250);
          const panel = page.locator(".ship-panel", { hasText: "'s ship" });
          inspected = true;
          check("tapping an enemy ship shows its details", (await panel.count()) > 0);
          check("enemy ship details have no moves or upgrade buttons", (await panel.locator(".moves-pill, button.up-card").count()) === 0);
          await shot(page, "3c-inspect");
          await panel.locator(".close-x").click().catch(() => {});
        }
      }
      // Use up this turn's moves so "nothing left to do" can happen.
      if (sailed && !pulsed) {
        for (let hop = 0; hop < 8; hop++) {
          if (await page.locator(".prompt.playing").count()) { await page.waitForTimeout(250); continue; }
          if (!(await page.locator("svg.board-svg rect.mark").count())) {
            const at = await page.evaluate(() => [...document.querySelectorAll("svg.board-svg > rect[style]")].findIndex((r) => r.querySelector("title")?.textContent?.includes("Tester's ship")));
            if (at < 0) break;
            await cell(page, at).click();
            await page.waitForTimeout(250);
            if (!(await page.locator("svg.board-svg rect.mark").count())) break;
          }
          const b = await page.locator("svg.board-svg rect.mark").last().boundingBox();
          if (!b) break;
          await page.mouse.click(b.x + b.width / 2, b.y + b.height / 2);
          await page.waitForTimeout(400);
          const toll = page.locator(".modal", { hasText: "Storm toll" });
          if (await toll.count()) { await toll.locator("button", { hasText: "Cancel" }).click(); break; }
        }
        for (let w = 0; w < 20 && (await page.locator(".prompt.playing").count()); w++) await page.waitForTimeout(200);
      }
      if (await page.locator("button.end-pulse").count()) {
        if (!pulsed) {
          await page.locator(".side").screenshot({ path: `${OUT}/3d-end-pulse.png` });
          await page.waitForTimeout(700);
          const secs = Number(/(\d+)s/.exec((await page.locator(".prompt .timer").textContent().catch(() => "")) ?? "")?.[1] ?? 99);
          check("turn timer drops to 10s or less once nothing is left", secs <= 10, `${secs}s`);
        }
        pulsed = true;
      }
      await end.click();
      turns++;
      await page.waitForTimeout(300);
      continue;
    }
    await page.waitForTimeout(400);
  }
  check("picked a starting island by clicking the map", picked);
  check("rolled the sailing die", rolled);
  check("selected a ship and sailed by clicking the map", sailed);
  check("played several turns", turns >= 2, `turns=${turns}`);
  // Whether a turn ends with nothing left to do depends on the dice, so this is informational only.
  console.log(`  · End turn pulse ${pulsed ? "seen" : "not seen this run"}`);
  check("event spotlight pops up over the board", spotlights > 0);
  const hs = new Set([...heights].map((x) => x.slice(1)));
  check("prompt bar keeps one height with and without the Skip button", hs.size === 1, [...heights].join(" "));
  check("event feed shows this turn's events", feed);
  check("log shows events", (await page.locator(".log .e").count()) > 10);
  const over = (await page.locator(".winner-box").count()) > 0;
  check("game reached the end screen", over);
  await shot(page, "5-end");
  await passAndPlay(browser, errors);
  check("no browser errors", errors.length === 0, errors.slice(0, 3).join(" | "));
  await browser.close();
  const failed = results.filter(([, ok]) => !ok).length;
  console.log(`${results.length - failed}/${results.length} UI checks passed (screenshots in ${OUT}/)`);
  process.exit(failed ? 1 : 0);
}

/** Two players share one browser tab: the device is handed over between turns and hands stay hidden. */
async function passAndPlay(browser: import("playwright-core").Browser, errors: string[]) {
  const page = await browser.newPage({ viewport: { width: 1440, height: 950 } });
  page.on("pageerror", (e) => errors.push(`pass-and-play: ${e}`));
  await page.goto(url);
  await page.fill("input", "Ann");
  await page.click("text=Create a room");
  await page.waitForSelector("text=Add player on this device");
  check("lobby: no name box until you ask to add a player", !(await page.locator("li.add-local").count()));
  await page.click("text=Add player on this device");
  await page.fill("li.add-local input", "Bea");
  await page.click("li.add-local >> text=Add");
  await page.waitForSelector("text=📱 this device");
  await page.click("text=Add AI captain");
  await page.locator("label.check", { hasText: "Slow AI" }).locator("input").click();
  await page.click("text=Set sail");
  await page.waitForSelector("svg.board-svg");
  const handed: string[] = [];
  let hiddenDuringHandoff = true, shownAfter = 0, shot = false;
  const board = boardFor("brine-reach");
  const t0 = Date.now();
  while (Date.now() - t0 < 120_000 && handed.length < 5) {
    await page.waitForTimeout(250);
    const ho = page.locator(".handoff");
    if (await ho.count()) {
      const name = ((await ho.locator("b").textContent()) ?? "").trim();
      if (await page.locator(".hand").count()) hiddenDuringHandoff = false;
      if (!shot) { await shot2(page); shot = true; }
      await ho.locator("button").click();
      handed.push(name);
      await page.waitForTimeout(300);
      if (await page.locator(".hand").count()) shownAfter++;
      continue;
    }
    const prompt = (await page.locator(".prompt").textContent()) ?? "";
    if (prompt.startsWith("Pick your")) {
      for (const isl of Object.values(board.islands)) {
        if (isl.kind !== "resource" || isl.skulls !== 1) continue;
        await cell(page, isl.squares[0]).click();
        await page.waitForTimeout(200);
        if (!((await page.locator(".prompt").textContent()) ?? "").startsWith("Pick your")) break;
      }
      continue;
    }
    const modal = page.locator(".modal:not(.handoff) button:not([disabled])").first();
    if (await modal.count()) { await modal.click().catch(() => {}); continue; }
    const roll = page.locator("button", { hasText: "Roll the sailing die" });
    if (await roll.count()) { await roll.click(); continue; }
    const end = page.locator("button", { hasText: /^End turn$/ });
    if (await end.count() && await end.isEnabled()) await end.click();
  }
  check("pass-and-play: device handed between both local players", handed.includes("Ann") && handed.includes("Bea"), handed.join(","));
  check("pass-and-play: no hand shown while the handoff screen is up", hiddenDuringHandoff);
  check("pass-and-play: the player's hand appears after they confirm", shownAfter > 0);
  await page.close();
}
const shot2 = (page: Page) => page.screenshot({ path: `${OUT}/6-handoff.png` });

main().catch((e) => { console.error(e); process.exit(1); });
