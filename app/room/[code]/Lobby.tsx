"use client";
import { useState } from "react";
import { emitAck, getSocket } from "../../../src/client/socket";
import { MAX_PLAYERS, MIN_PLAYERS } from "../../../src/game/engine";
import { MAPS } from "../../../src/game/maps";
import { PLAYER_COLORS } from "../../../src/game/rules";
import type { LobbyView } from "../../../src/server/protocol";

export default function Lobby({ lobby }: { lobby: LobbyView }) {
  const [error, setError] = useState("");
  const [localName, setLocalName] = useState("");
  const [adding, setAdding] = useState(false);
  const addLocal = () => {
    if (!localName.trim()) return;
    socket.emit("room:addLocal", localName.trim());
    setLocalName("");
    setAdding(false);
  };
  const socket = getSocket();
  const { settings, isHost } = lobby;
  const link = typeof window !== "undefined" ? `${window.location.origin}/room/${lobby.code}` : "";

  async function start() {
    const res = await emitAck("room:start");
    if (res.error) setError(res.error);
  }

  return (
    <main className="lobby">
      <h1 className="logo small">Brine <span>Barons</span></h1>
      <div className="card col">
        <h2 style={{ margin: 0 }}>Room <code>{lobby.code}</code></h2>
        <p className="muted" style={{ margin: 0 }}>
          Share this code or link: <code>{link}</code> <CopyButton text={link} />
        </p>
        <h3>Captains ({lobby.seats.length}/{MAX_PLAYERS})</h3>
        <ul className="seats">
          {lobby.seats.map((s, i) => (
            <li key={i} className={s.connected ? "" : "offline"}>
              <span>
                <span className="dot" style={{ background: PLAYER_COLORS[i % PLAYER_COLORS.length] }} />
                {s.kind === "ai" ? "🤖 " : "🏴‍☠️ "}
                {s.name}
                {i === lobby.you && " (you)"}
                {s.isHost && <span className="tag">host</span>}
                {s.yours && lobby.seats.filter((x) => x.yours).length > 1 && <span className="tag">📱 this device</span>}
                {!s.connected && <span className="tag">offline</span>}
              </span>
              {(isHost || s.yours) && !s.isHost && i !== lobby.you && <button className="link" onClick={() => socket.emit("room:removeSeat", i)}>remove</button>}
            </li>
          ))}
          {adding && (
            <li className="add-local">
              <input autoFocus value={localName} maxLength={20} placeholder="Player name" onChange={(e) => setLocalName(e.target.value)}
                onKeyDown={(e) => { if (e.key === "Enter") addLocal(); if (e.key === "Escape") setAdding(false); }} />
              <button className="primary small" disabled={!localName.trim()} onClick={addLocal}>Add</button>
              <button className="link" onClick={() => { setAdding(false); setLocalName(""); }}>cancel</button>
            </li>
          )}
        </ul>
        {lobby.seats.length < MAX_PLAYERS && (
          <div className="row">
            {isHost && <button onClick={() => socket.emit("room:addAi")}>+ Add AI captain</button>}
            {!adding && <button onClick={() => setAdding(true)}>+ Add player on this device</button>}
          </div>
        )}
        <p className="muted" style={{ margin: 0, fontSize: 13 }}>Players on the same device take turns passing it around; their cards stay hidden until they confirm it's them.</p>
        <h3>Settings</h3>
        <p className="muted" style={{ margin: 0 }}>Map: {MAPS[settings.mapId]?.name}</p>
        {isHost ? (
          <>
            <label className="check" style={{ gap: 8 }}>
              Infamy to win
              <select value={settings.winTarget} onChange={(e) => socket.emit("room:settings", { winTarget: Number(e.target.value) })}>
                {Array.from({ length: 16 }, (_, i) => i + 5).map((n) => <option key={n} value={n}>{n}</option>)}
              </select>
            </label>
            <label className="check" style={{ gap: 8 }}>
              <input type="checkbox" checked={settings.slowAi} onChange={(e) => socket.emit("room:settings", { slowAi: e.target.checked })} />
              🐢 Slow AI: AI captains pause longer so everyone can follow (can change mid-game)
            </label>
          </>
        ) : (
          <p style={{ margin: 0 }}>First to {settings.winTarget} Infamy. {settings.slowAi ? "🐢 Slow AI is on." : ""} Waiting for the host to start…</p>
        )}
        {isHost && (
          <button className="primary big" disabled={lobby.seats.length < MIN_PLAYERS} onClick={start}>
            {lobby.seats.length < MIN_PLAYERS ? `Need ${MIN_PLAYERS}+ captains` : "Set sail"}
          </button>
        )}
        {error && <p className="error">{error}</p>}
      </div>
    </main>
  );
}

function CopyButton({ text }: { text: string }) {
  const [state, setState] = useState<"idle" | "copied" | "failed">("idle");

  async function copy() {
    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(text);
      } else {
        // Fallback for plain-http origins (e.g. a LAN IP), where the Clipboard API is unavailable.
        const ta = document.createElement("textarea");
        ta.value = text;
        ta.setAttribute("readonly", "");
        ta.style.position = "fixed";
        ta.style.opacity = "0";
        document.body.appendChild(ta);
        ta.select();
        const ok = document.execCommand("copy");
        document.body.removeChild(ta);
        if (!ok) throw new Error("copy failed");
      }
      setState("copied");
    } catch {
      setState("failed");
    }
    setTimeout(() => setState("idle"), 1800);
  }

  return (
    <button
      className={`copy-btn ${state}`}
      onClick={copy}
      title={state === "copied" ? "Copied!" : state === "failed" ? "Couldn't copy" : "Copy link"}
      aria-label={state === "copied" ? "Copied" : "Copy link"}
    >
      {state === "copied" ? (
        <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <polyline points="20 6 9 17 4 12" />
        </svg>
      ) : (
        <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <rect x="9" y="9" width="12" height="12" rx="2" />
          <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
        </svg>
      )}
    </button>
  );
}
