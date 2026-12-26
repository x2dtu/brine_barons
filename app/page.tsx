"use client";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { emitAck, getName, getToken, setName } from "../src/client/socket";

export default function Home() {
  const router = useRouter();
  const [name, setNameState] = useState("");
  const [code, setCode] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => setNameState(getName()), []);

  async function create() {
    setBusy(true);
    setName(name);
    const res = await emitAck<{ code?: string; error?: string }>("room:create", { name, token: getToken() });
    setBusy(false);
    if (res.error || !res.code) return setError(res.error ?? "Couldn't create a room.");
    router.push(`/room/${res.code}`);
  }

  function join() {
    const c = code.trim().toUpperCase();
    if (!/^[A-Z]{4}$/.test(c)) return setError("Room codes are 4 letters.");
    setName(name);
    router.push(`/room/${c}`);
  }

  return (
    <main className="home">
      <h1 className="logo">Brine <span>Barons</span></h1>
      <p className="tagline">
        Captain a fleet across a stormy archipelago. Conquer islands for resources, build and arm your ships, trade,
        threaten and bribe your rivals, dig up treasure, and stay out of the wandering storm. First to 10 Infamy wins.
      </p>
      <div className="card home-card">
        <label>
          Your name
          <input value={name} maxLength={20} onChange={(e) => setNameState(e.target.value)} placeholder="Captain Brine" />
        </label>
        <button className="primary" disabled={busy || !name.trim()} onClick={create}>Create a room</button>
        <div className="divider">or join one</div>
        <div className="row">
          <input value={code} maxLength={4} onChange={(e) => setCode(e.target.value.toUpperCase())} placeholder="CODE" className="code-input" onKeyDown={(e) => e.key === "Enter" && join()} />
          <button disabled={!name.trim()} onClick={join}>Join</button>
        </div>
        {error && <p className="error">{error}</p>}
      </div>
      <details className="card rules">
        <summary>How to play</summary>
        <ul>
          <li><b>Infamy</b> = ships in your fleet + islands you own + Infamy cards. First to 10 wins on the spot.</li>
          <li><b>Start of turn:</b> draw a resource card for each island you own (not if the storm covers all its ports).</li>
          <li><b>Sail:</b> roll the die and share the spaces across your fleet. Each mast adds a space for its ship. No diagonals, no passing through land, barriers or other ships.</li>
          <li><b>Build:</b> ship (2 wood, 1 iron, 2 gold), cannon (2 iron, 1 rum, 1 gold), mast (1 wood, 2 rum), life (1 of each). Max 3 ships, 2 cannons, 2 masts, 3 lives.</li>
          <li><b>Conquer</b> an island from its port: d6 + your cannons vs d6 + its skulls. Ties go to the attacker. Lose and your ship loses a life.</li>
          <li><b>Battle</b> an adjacent ship: d6 + cannons each, ties to the attacker. Sink a ship to earn an Infamy card.</li>
          <li><b>Trade, threaten, bribe</b> from ports, markets or next to a ship. A deal forms a treaty: no attacking each other for the rest of the turn.</li>
          <li><b>Stash loot:</b> 5 gold buys an Infamy card. <b>Markets:</b> swap any 2 cards for 1 of your choice.</li>
          <li><b>Dig sites (✕):</b> stop on one (or next to it, if it's on land) to draw a treasure card. Mostly gold, sometimes trouble.</li>
          <li><b>The storm</b> moves whenever the sailing die shows 1. Crossing its edge costs 2 cards. Nothing reaches across its edge.</li>
        </ul>
      </details>
    </main>
  );
}
