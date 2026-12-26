# Brine Barons

A pirate strategy game for 2–6 captains in the browser. Any seat can be a human (online over WebSockets) or an AI.
Sail your fleet around an 18 × 12 archipelago, conquer resource islands, build and arm ships, trade, threaten and
bribe rivals, dig up treasure, and dodge the wandering storm. The first captain to **10 Infamy** wins.

**Infamy** = ships in your fleet + islands you own + Infamy cards (earned by sinking ships, from treasure, or by
stashing 5 gold).

## Running it

```bash
npm install
npx next build
PORT=3002 npm start          # http://127.0.0.1:3002 (binds loopback unless HOST is set)
```

**Pass-and-play:** in the lobby, **+ Add player on this device** seats another person on the same screen. When one of
them needs to act, a "Pass the device" screen comes up first, and their cards only show after they confirm it's
them. While anyone else (another device or an AI) is playing, a shared device shows no one's cards. Shared devices
get 15 extra seconds on negotiation timers for passing the device around.

`npm run dev` runs the dev server with reload. Open the URL, create a room, share the 4-letter code or link, add AI
captains if you like and press **Set sail**. Each browser tab is its own player, so you can test multiplayer locally.

## Verifying changes

```bash
npx tsc --noEmit && npm test                 # typecheck + rules tests
npm run simulate 2000                        # AI-only games: illegal states, stuck games, seat balance
npx next build && PORT=3002 npm start        # in the background
npm run e2e -- http://127.0.0.1:3002         # 3 socket clients + 1 AI play a full game; checks for hidden-info leaks
npm run ui-test -- http://127.0.0.1:3002     # plays a short game in Chrome through the real UI (screenshots in ui-test-output/)
npm run test:pass-play                       # pass-and-play table trades with hand-built positions (own server on :3011)
```

## Project layout

```
server.ts                  Next + Socket.IO on one port; /healthz; binds 127.0.0.1 unless HOST is set
src/game/maps/             map data (grid strings + island list + barriers); add a map here
src/game/board.ts          map compiler and checks (ports enterable, every sea square reachable), coordinates
src/game/rules.ts          RuleSet: costs, caps, dig-site count, timers, plus RuleHooks for rule changes
src/game/treasure.ts       treasure deck: each card is data + a resolve() using the Ctx helper API
src/game/engine.ts         pure rules engine: createGame, applyAction, viewFor (hides hands, deck order, RNG)
src/game/ai.ts             heuristic AI (turns, negotiation answers, treasure choices); sees only its own view
src/game/helpers.ts        client helpers (reachable squares, moves left)
src/game/sandbox.ts        hand-built positions for rules tests
src/server/rooms.ts        rooms, seats, host controls, AI pacing, negotiation timers, AFK, stand-ins, rematch
app/room/[code]/           Lobby, Game (panels, modals) and Board (SVG map)
scripts/                   test.ts, simulate.ts, e2e.ts, ui-test.ts
```

### Adding content (Stage 2)

- **Map:** copy `src/game/maps/brineReach.ts`, edit the grid (`.` water, `#` plain island, lowercase = island land,
  UPPERCASE = that island's port), the island list and the barriers, then register it in `maps/index.ts`.
  `compileMap` refuses maps with unreachable water or ports that can't be entered.
- **Treasure card:** add an entry to `TREASURE` in `treasure.ts` (`count`, `text`, optional `choice` kind,
  `resolve`). If it needs a new kind of choice, add the UI in `Game.tsx` (`PendingModal`) and the AI pick in
  `ai.ts` (`treasureChoice`).
- **Rule changes:** numbers and costs live in `RuleSet`; `RuleHooks` has attack/defense bonuses, income and sailing
  bonus hooks. Add new hooks there rather than special-casing the engine.

## Rulings

Where the rules leave a gap, the game does this:

**Resources and dice**
- All dice are d6. The resource supply is infinite: face-up piles never run out and the facedown deck is a random draw.
- Infamy cards are unlimited.

**Setup**
- Starting order: everyone rolls (ties at the top re-roll); highest picks first, picking goes counter-clockwise
  (down the seat order), the last picker takes the first turn, and play goes clockwise (up the seat order).
- 3 dig sites (4 with 5–6 players) and the storm are placed at random squares; the storm is re-placed until it covers
  no one-skull island's port.

**Sailing**
- Mast moves are spent before the shared die roll. Ships (and masts) built after rolling don't add movement that turn.
- Crossing the storm's edge (in or out) costs 2 cards of your choice per crossing; moving inside it is free.
  Without 2 cards you can't cross.
- Rolling a 1 moves the storm before you sail; you still have 1 move (plus masts).
- You must roll before ending a turn when you have a ship.

**Fighting**
- Each ship may attack each target once per turn (threats also once per target per ship). Attacking needs no roll first.
- Unowned islands defend with a random roll (there's no "player to the left" online).
- Attacks on islands are allowed while the storm covers the port; the storm only blocks trading there.
- Sinking ships through treasure cards never gives Infamy.

**Negotiation (online)**
- Trades: only the active player proposes, to any player they can trade with (in their port, they're in yours, next
  to each other, or either is docked at an open market). The other side accepts, rejects or counters (up to 4
  counters); 45 s of silence is a rejection. Trades are announced publicly.
- Threats: demand specific cards from a ship you're next to or an owned island you're in the port of. Paying forms a
  treaty; refusing changes nothing (you may still attack). 45 s timeout = refuse.
- Bribes: declaring an attack on an owned target whose owner holds cards opens a 15 s bribe window. The defender
  offers cards; the attacker takes them (treaty, no fight) or rejects (the defender may raise, up to 5 offers).
  Timing out means fight.
- Treaties last until the end of the active player's turn and block attacks, threats and treasure effects between
  the two players.

**Captain without a ship**
- With no islands and no Infamy cards you take 1 resource of your choice; then roll two dice (doubles = a ship).
  Otherwise you may build one, pay 5 gold, trade in an Infamy card or abandon an island. New ships go in a free port
  of yours (your choice if several), else at a random spot.

**Treasure**
- Digging is optional: stop on the dig site (or next to it when it's on land, not across a barrier or the storm edge).
- A ship relocated onto land or another ship goes to the nearest empty sea square.
- When a dig site moves under one of your own ships you dig it again at once.
- Pickpocket takes a random card (online there's no fanned hand to choose from).

**Timers**
- A human who doesn't act for 60 s on their own turn has the AI finish that turn; pending treasure and placement
  choices also get the AI's pick after 60 s. The host can hand a disconnected player's seat to the AI.

## Treasure deck (44 cards)

| Count | Card | Effect |
|---|---|---|
| 7 | Loose Coins | +1 gold |
| 8 | Chest of Doubloons | +2 gold |
| 5 | Captain's Hoard | +3 gold |
| 1 | Sunken Vault | +5 gold |
| 1 | Devil's Bargain | +4 gold, this ship loses a life |
| 1 | Shipwright's Crate | +1 wood, +1 iron |
| 1 | Rum Cache | +2 rum |
| 1 | Mixed Cargo | any 2 resources |
| 1 | Salvaged Cannon | +1 cannon on this ship (if room) |
| 2 | Spare Mast | +1 mast on this ship (if room) |
| 1 | Ship's Surgeon | this ship back to full lives |
| 1 | Tall Tale | +1 Infamy card |
| 2 | Pickpocket | steal 1 random card from a player |
| 1 | Harbor Embargo | name a resource; everyone else hands you all of it |
| 1 | Lifeline Heist | an enemy ship loses a life, this ship gains one |
| 1 | Trade Winds | move this ship to any empty sea square |
| 1 | Storm Caller | you place the storm |
| 1 | Siren's Song | move an enemy ship into the storm |
| 1 | Forged Deed | optionally swap one of your islands with an enemy's |
| 1 | Broadside from the Fog | an enemy ship loses a life |
| 1 | Double or Nothing | you and an enemy roll; winner (ties: you) takes all the loser's gold |
| 1 | Booby Trap | this ship loses a life |
| 1 | Cursed Idol | discard 2 cards of your choice |
| 1 | Kraken | this ship goes to a random spot; your turn ends |
| 1 | Tax Collector | hand over all your gold or this ship loses a life (no gold: the life) |

## Deployment

`render.yaml` is a Render Blueprint (free web service, one instance, `HOST=0.0.0.0` so Render's proxy can reach it,
`/healthz` health check). Rooms live in memory and are lost when the free service sleeps or redeploys.
