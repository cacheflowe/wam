/**
 * DebugHud — Hotkey-toggleable (D / H) minimalist monochrome HUD for `#visuals-app`.
 * Displays Oversite sync status, filterable incoming stream messages, Bar:Beat:Step
 * timing, slot->visual module routing with live energy bars, Post-FX rack bindings,
 * camera/scene auto-director controls, and the offline groove simulator.
 */
import React, { useEffect, useState } from "react";
import { MODULATION_RULES } from "../engine/visual-bus.js";
import { VISUAL_MODULES, defaultModuleForInstrument } from "../modules/registry.js";
import { SCENE_PRESETS } from "../scenes/registry.js";
import { FX_DEFINITIONS } from "../fx/registry.js";
import { CAMERA_MODES } from "../camera/CameraDirector.jsx";
import { DEFAULT_SIM_SLOTS } from "../engine/mock-simulator.js";
import { StoreKeys } from "../../web-audio/global/store-keys.js";

const STYLES = {
  pill: {
    position: "fixed",
    top: 10,
    right: 10,
    zIndex: 40,
    display: "flex",
    alignItems: "center",
    gap: 8,
    padding: "5px 10px",
    borderRadius: 4,
    background: "rgba(10, 11, 16, 0.85)",
    border: "1px solid rgba(255,255,255,0.14)",
    color: "#d4d8e4",
    fontFamily: '"IBM Plex Mono", monospace',
    fontSize: 11,
    cursor: "pointer",
    backdropFilter: "blur(6px)",
  },
  panel: {
    position: "fixed",
    top: 10,
    right: 10,
    bottom: 10,
    width: "min(390px, calc(100vw - 20px))",
    zIndex: 50,
    display: "flex",
    flexDirection: "column",
    background: "rgba(9, 10, 15, 0.9)",
    border: "1px solid rgba(255,255,255,0.16)",
    borderRadius: 6,
    color: "#dce1ec",
    fontFamily: '"IBM Plex Mono", monospace',
    fontSize: 11,
    lineHeight: 1.35,
    backdropFilter: "blur(10px)",
    overflow: "hidden",
  },
  header: {
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    padding: "8px 10px",
    borderBottom: "1px solid rgba(255,255,255,0.1)",
    background: "rgba(255,255,255,0.03)",
  },
  tabs: {
    display: "flex",
    borderBottom: "1px solid rgba(255,255,255,0.1)",
    background: "rgba(255,255,255,0.02)",
  },
  body: {
    flex: 1,
    overflowY: "auto",
    padding: "10px",
    display: "flex",
    flexDirection: "column",
    gap: 10,
  },
  input: {
    width: "100%",
    boxSizing: "border-box",
    background: "#0d0f17",
    color: "#e2e8f0",
    border: "1px solid #2b3145",
    borderRadius: 3,
    padding: "4px 6px",
    fontFamily: "inherit",
    fontSize: 11,
    margin: 0,
    height: 26,
  },
  btn: {
    background: "#161925",
    color: "#e2e8f0",
    border: "1px solid #30374e",
    borderRadius: 3,
    padding: "3px 8px",
    fontFamily: "inherit",
    fontSize: 11,
    cursor: "pointer",
    margin: 0,
    lineHeight: 1.2,
    height: "auto",
    width: "auto",
  },
  row: {
    display: "flex",
    alignItems: "center",
    gap: 6,
  },
  sectionCard: {
    padding: "8px",
    borderRadius: 4,
    background: "rgba(255,255,255,0.025)",
    border: "1px solid rgba(255,255,255,0.08)",
    display: "flex",
    flexDirection: "column",
    gap: 6,
  },
};

function statusColor(status, simRunning) {
  if (simRunning) return "#a855f7";
  if (status === "connected") return "#22c55e";
  if (status === "connecting") return "#f59e0b";
  return "#64748b";
}

export default function DebugHud({
  bus,
  sync,
  sim,
  visible,
  onToggleVisible,
  sceneId,
  onSelectScene,
  autoCycleBars,
  onChangeAutoCycleBars,
  cameraMode,
  onChangeCameraMode,
  cutBars,
  onChangeCutBars,
  materialMode,
  onChangeMaterialMode,
  slotOverrides,
  onChangeSlotModule,
  fxConfig,
  onUpdateFx,
  onToggleFullscreen,
}) {
  const [tab, setTab] = useState("stream");
  const [filter, setFilter] = useState("all");
  const [transport, setTransport] = useState(sync.settings.transport || "distributed");
  const [url, setUrl] = useState(sync.settings.url);
  const [channel, setChannel] = useState(sync.settings.channel);
  const [snap, setSnap] = useState(() => ({
    status: sync.status,
    simRunning: sim.running,
    bpm: bus.clock.bpm,
    bar: bus.clock.bar,
    beat: bus.clock.beat,
    step: bus.clock.step,
    playing: bus.clock.playing,
    songName: bus.songName,
    slots: bus.slots,
    messages: [...sync.messages],
    logPaused: sync.logPaused,
    slotEnergies: {},
  }));

  // Throttled 15Hz HUD snapshot ONLY while HUD is visible (0 overhead when hidden)
  useEffect(() => {
    const sample = () => {
      const slotEnergies = {};
      for (const s of bus.slots) {
        const key = String(s.id ?? `slot:${s.slot}`);
        slotEnergies[key] = bus.getSignalForSlot(s.id ?? `slot:${s.slot}`)?.energy ?? 0;
      }
      setSnap({
        status: sync.status,
        simRunning: sim.running,
        bpm: Math.round(bus.clock.bpm * 10) / 10,
        bar: bus.clock.bar,
        beat: bus.clock.beat,
        step: bus.clock.step,
        playing: bus.clock.playing,
        songName: bus.songName,
        slots: [...bus.slots],
        messages: [...sync.messages],
        logPaused: sync.logPaused,
        slotEnergies,
      });
    };
    sample();
    if (!visible) {
      return sync.onChange(sample);
    }
    const id = setInterval(sample, 65);
    return () => clearInterval(id);
  }, [bus, sync, sim, visible]);

  if (!visible) {
    return (
      <button
        type="button"
        style={STYLES.pill}
        onClick={onToggleVisible}
        title="Show Debug & Stage Controls [D / H]"
      >
        <span
          style={{
            width: 7,
            height: 7,
            borderRadius: "50%",
            background: statusColor(snap.status, snap.simRunning),
          }}
        />
        <span>{snap.simRunning ? "SIM" : snap.status.toUpperCase()}</span>
        <span style={{ opacity: 0.65 }}>
          {snap.bar + 1}:{snap.beat + 1}:{String(snap.step + 1).padStart(2, "0")}
        </span>
        <span style={{ opacity: 0.5 }}>[D]</span>
      </button>
    );
  }

  const filteredMessages = snap.messages.filter((m) => {
    if (filter === "all") return true;
    if (filter === "trigger") return m.key === StoreKeys.TRIGGER;
    if (filter === "beat") return m.key === StoreKeys.TRANSPORT_BEAT;
    if (filter === "instruments") return m.key === StoreKeys.INSTRUMENTS_LIST;
    return true;
  });

  const activeSlots = snap.slots.length ? snap.slots : DEFAULT_SIM_SLOTS;

  return (
    <aside style={STYLES.panel}>
      {/* Top Status Bar */}
      <div style={STYLES.header}>
        <div style={STYLES.row}>
          <span
            style={{
              width: 8,
              height: 8,
              borderRadius: "50%",
              background: statusColor(snap.status, snap.simRunning),
            }}
          />
          <strong style={{ letterSpacing: "0.06em" }}>WAM // VISUALS</strong>
          {snap.songName && <span style={{ opacity: 0.6 }}>· {snap.songName}</span>}
        </div>
        <div style={STYLES.row}>
          <span style={{ color: "#94a3b8", fontVariantNumeric: "tabular-nums" }}>
            {snap.bar + 1}:{snap.beat + 1}:{String(snap.step + 1).padStart(2, "0")} · {snap.bpm} BPM
          </span>
          <button type="button" style={STYLES.btn} onClick={onToggleFullscreen} title="Toggle Fullscreen [F]">
            ⛶
          </button>
          <button type="button" style={STYLES.btn} onClick={onToggleVisible} title="Hide HUD [D / H]">
            ✕
          </button>
        </div>
      </div>

      {/* Navigation Tabs */}
      <div style={STYLES.tabs}>
        {[
          ["stream", "Stream"],
          ["stage", "Stage"],
          ["fx", "FX"],
          ["sim", "Sim"],
        ].map(([id, label]) => (
          <button
            key={id}
            type="button"
            onClick={() => setTab(id)}
            style={{
              ...STYLES.btn,
              flex: 1,
              border: "none",
              borderRadius: 0,
              padding: "7px 4px",
              borderBottom: tab === id ? "2px solid #f8fafc" : "2px solid transparent",
              background: tab === id ? "rgba(255,255,255,0.06)" : "transparent",
              color: tab === id ? "#ffffff" : "#94a3b8",
            }}
          >
            {label}
          </button>
        ))}
      </div>

      <div style={STYLES.body}>
        {tab === "stream" && (
          <>
            <div style={STYLES.sectionCard}>
              <div style={{ ...STYLES.row, justifyContent: "space-between" }}>
                <span style={{ color: "#94a3b8", textTransform: "uppercase", fontSize: 10 }}>
                  Sync Observer ({snap.status})
                </span>
                <a href="#playground-app" style={{ color: "#93c5fd", textDecoration: "none", fontSize: 10 }}>
                  Playground ↗
                </a>
              </div>
              <div style={STYLES.row}>
                <select
                  style={{ ...STYLES.input, flex: 2 }}
                  value={transport}
                  onChange={(e) => setTransport(e.target.value)}
                  aria-label="Sync Transport"
                >
                  <option value="broadcast">AppStoreBroadcast (BroadcastChannel)</option>
                  <option value="distributed">AppStoreDistributed (WebSocket)</option>
                </select>
                <input
                  style={{ ...STYLES.input, flex: 1 }}
                  value={channel}
                  onChange={(e) => setChannel(e.target.value)}
                  placeholder="wam"
                  aria-label="Sync Channel"
                />
              </div>
              {transport === "distributed" && (
                <div style={STYLES.row}>
                  <input
                    style={{ ...STYLES.input, flex: 1 }}
                    value={url}
                    onChange={(e) => setUrl(e.target.value)}
                    placeholder="ws://localhost:3003/ws"
                    aria-label="Oversite WebSocket URL"
                  />
                </div>
              )}
              <div style={STYLES.row}>
                <button
                  type="button"
                  style={{ ...STYLES.btn, flex: 1, borderColor: "#475569" }}
                  onClick={() => sync.connect({ transport, url: url.trim(), channel: channel.trim() || "wam" })}
                >
                  Connect Observer
                </button>
                <button
                  type="button"
                  style={STYLES.btn}
                  onClick={() => sync.disconnect({ save: true })}
                >
                  Disconnect
                </button>
              </div>
            </div>

            <div style={STYLES.sectionCard}>
              <div style={{ ...STYLES.row, justifyContent: "space-between" }}>
                <div style={STYLES.row}>
                  {[
                    ["all", "All"],
                    ["trigger", "Trigger"],
                    ["beat", "Beat"],
                    ["instruments", "Slots"],
                  ].map(([k, lbl]) => (
                    <button
                      key={k}
                      type="button"
                      onClick={() => setFilter(k)}
                      style={{
                        ...STYLES.btn,
                        padding: "2px 6px",
                        fontSize: 10,
                        borderColor: filter === k ? "#f8fafc" : "#262b3d",
                        color: filter === k ? "#fff" : "#94a3b8",
                      }}
                    >
                      {lbl}
                    </button>
                  ))}
                </div>
                <div style={STYLES.row}>
                  <button
                    type="button"
                    style={{ ...STYLES.btn, padding: "2px 6px", fontSize: 10 }}
                    onClick={() => sync.setLogPaused(!snap.logPaused)}
                  >
                    {snap.logPaused ? "Resume" : "Pause"}
                  </button>
                  <button
                    type="button"
                    style={{ ...STYLES.btn, padding: "2px 6px", fontSize: 10 }}
                    onClick={() => sync.clearMessages()}
                  >
                    Clear
                  </button>
                </div>
              </div>

              <div
                style={{
                  maxHeight: 360,
                  overflowY: "auto",
                  display: "flex",
                  flexDirection: "column",
                  gap: 3,
                  fontSize: 10,
                }}
              >
                {filteredMessages.length === 0 ? (
                  <div style={{ opacity: 0.5, padding: "12px 4px", textAlign: "center" }}>
                    No messages yet — connect to Oversite or run the Offline Simulator [Space].
                  </div>
                ) : (
                  filteredMessages.map((msg) => (
                    <div
                      key={msg.id}
                      style={{
                        display: "flex",
                        gap: 6,
                        padding: "3px 5px",
                        borderRadius: 3,
                        background: "rgba(255,255,255,0.02)",
                        borderLeft: `2px solid ${msg.payload?.color || (msg.key === StoreKeys.TRANSPORT_BEAT ? "#64748b" : "#94a3b8")}`,
                      }}
                    >
                      <span style={{ opacity: 0.45, flexShrink: 0 }}>{msg.source}</span>
                      <span style={{ color: "#cbd5e1", flexShrink: 0 }}>{msg.key}</span>
                      <span style={{ opacity: 0.85, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                        {msg.summary}
                      </span>
                    </div>
                  ))
                )}
              </div>
            </div>
          </>
        )}

        {tab === "stage" && (
          <>
            <div style={STYLES.sectionCard}>
              <span style={{ color: "#94a3b8", textTransform: "uppercase", fontSize: 10 }}>
                Scene Presets [1-{SCENE_PRESETS.length}]
              </span>
              <div style={{ ...STYLES.row, flexWrap: "wrap" }}>
                {SCENE_PRESETS.map((sc) => (
                  <button
                    key={sc.id}
                    type="button"
                    onClick={() => onSelectScene(sc.id)}
                    style={{
                      ...STYLES.btn,
                      flex: "1 1 44%",
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "center",
                      gap: 5,
                      borderColor: sceneId === sc.id ? "#f8fafc" : "#2e3448",
                      background: sceneId === sc.id ? "rgba(255,255,255,0.12)" : "#141722",
                    }}
                  >
                    <span>
                      [{sc.hotkey}] {sc.label}
                    </span>
                    {sc.engine === "vgpu" && (
                      <span
                        style={{
                          fontSize: 9,
                          padding: "1px 4px",
                          borderRadius: 3,
                          border: "1px solid #475569",
                          color: "#cbd5e1",
                          letterSpacing: "0.04em",
                        }}
                      >
                        GPU
                      </span>
                    )}
                  </button>
                ))}
              </div>
              <div style={{ ...STYLES.row, justifyContent: "space-between" }}>
                <span style={{ opacity: 0.75 }}>Material Inversion [M]</span>
                <select
                  style={{ ...STYLES.input, width: 135 }}
                  value={materialMode}
                  onChange={(e) => onChangeMaterialMode(e.target.value)}
                >
                  <option value="auto">Auto (4-Bar Flip)</option>
                  <option value="glossy">Obsidian Glossy</option>
                  <option value="toon">Dark Toon + Edge</option>
                </select>
              </div>
              <div style={{ ...STYLES.row, justifyContent: "space-between" }}>
                <span style={{ opacity: 0.75 }}>Auto-Cycle Scene</span>
                <select
                  style={{ ...STYLES.input, width: 120 }}
                  value={String(autoCycleBars)}
                  onChange={(e) => onChangeAutoCycleBars(Number(e.target.value))}
                >
                  <option value="0">Off</option>
                  <option value="8">Every 8 Bars</option>
                  <option value="16">Every 16 Bars</option>
                  <option value="32">Every 32 Bars</option>
                </select>
              </div>
            </div>

            <div style={STYLES.sectionCard}>
              <span style={{ color: "#94a3b8", textTransform: "uppercase", fontSize: 10 }}>Camera Director [C]</span>
              <div style={STYLES.row}>
                {CAMERA_MODES.map((m) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => onChangeCameraMode(m)}
                    style={{
                      ...STYLES.btn,
                      flex: 1,
                      textTransform: "capitalize",
                      borderColor: cameraMode === m ? "#f8fafc" : "#2e3448",
                      background: cameraMode === m ? "rgba(255,255,255,0.12)" : "#141722",
                    }}
                  >
                    {m}
                  </button>
                ))}
              </div>
              {cameraMode === "director" && (
                <div style={{ ...STYLES.row, justifyContent: "space-between" }}>
                  <span style={{ opacity: 0.75 }}>Angle Cut Count</span>
                  <select
                    style={{ ...STYLES.input, width: 120 }}
                    value={String(cutBars)}
                    onChange={(e) => onChangeCutBars(Number(e.target.value))}
                  >
                    <option value="2">Every 2 Bars</option>
                    <option value="4">Every 4 Bars</option>
                    <option value="8">Every 8 Bars</option>
                  </select>
                </div>
              )}
            </div>

            <div style={STYLES.sectionCard}>
              <span style={{ color: "#94a3b8", textTransform: "uppercase", fontSize: 10 }}>
                Slot → 3D Visual Routing
              </span>
              {activeSlots.map((slot, idx) => {
                const key = String(slot.id ?? `slot:${slot.slot ?? idx}`);
                const selectedMod = slotOverrides[key] || defaultModuleForInstrument(slot.instrument);
                const energy = Math.min(1, snap.slotEnergies[key] ?? 0);
                return (
                  <div key={key} style={{ display: "flex", flexDirection: "column", gap: 3 }}>
                    <div style={{ ...STYLES.row, justifyContent: "space-between" }}>
                      <div style={STYLES.row}>
                        <span
                          style={{
                            width: 8,
                            height: 8,
                            borderRadius: 2,
                            background: slot.color || "#fff",
                          }}
                        />
                        <span>
                          #{slot.slot} {slot.name || slot.instrument}
                        </span>
                      </div>
                      <select
                        style={{ ...STYLES.input, width: 165 }}
                        value={selectedMod}
                        onChange={(e) => onChangeSlotModule(key, e.target.value)}
                      >
                        {VISUAL_MODULES.map((mod) => (
                          <option key={mod.id} value={mod.id}>
                            {mod.label}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div style={{ height: 2, background: "#161923", borderRadius: 2, overflow: "hidden" }}>
                      <div
                        style={{
                          width: `${Math.round(energy * 100)}%`,
                          height: "100%",
                          background: slot.color || "#f8fafc",
                        }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          </>
        )}

        {tab === "fx" && (
          <div style={STYLES.sectionCard}>
            <span style={{ color: "#94a3b8", textTransform: "uppercase", fontSize: 10 }}>
              Post-Processing Rack (Musical Triggers)
            </span>
            {FX_DEFINITIONS.map((def) => {
              const cfg = fxConfig[def.id] || {};
              return (
                <div
                  key={def.id}
                  style={{
                    padding: "6px 0",
                    borderBottom: "1px solid rgba(255,255,255,0.06)",
                    display: "flex",
                    flexDirection: "column",
                    gap: 5,
                  }}
                >
                  <div style={{ ...STYLES.row, justifyContent: "space-between" }}>
                    <label style={{ ...STYLES.row, margin: 0, cursor: "pointer" }}>
                      <input
                        type="checkbox"
                        checked={!!cfg.enabled}
                        onChange={(e) => onUpdateFx(def.id, { enabled: e.target.checked })}
                        style={{ margin: 0 }}
                      />
                      <strong>{def.label}</strong>
                    </label>
                    <div style={STYLES.row}>
                      {def.modes && (
                        <select
                          style={{ ...STYLES.input, width: 88, textTransform: "capitalize" }}
                          value={cfg.mode || def.defaultMode}
                          onChange={(e) => onUpdateFx(def.id, { mode: e.target.value })}
                          title="Compositing blend mode"
                        >
                          {def.modes.map((m) => (
                            <option key={m} value={m}>
                              {m}
                            </option>
                          ))}
                        </select>
                      )}
                      <select
                        style={{ ...STYLES.input, width: 120 }}
                        value={cfg.rule || "none"}
                        onChange={(e) => onUpdateFx(def.id, { rule: e.target.value })}
                        title="Musical trigger / count binding"
                      >
                        {MODULATION_RULES.map((r) => (
                          <option key={r.id} value={r.id}>
                            {r.label}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>

                  <div style={{ ...STYLES.row, fontSize: 10 }}>
                    <span style={{ width: 48, opacity: 0.65 }}>{def.baseLabel || "Base"}</span>
                    <input
                      type="range"
                      min={def.min}
                      max={def.max}
                      step={def.step}
                      value={cfg.base ?? def.defaultBase}
                      title={`${def.baseLabel || "Base"}: ${cfg.base ?? def.defaultBase}`}
                      onChange={(e) => onUpdateFx(def.id, { base: parseFloat(e.target.value) })}
                      style={{ flex: 1, margin: 0 }}
                    />
                    <span style={{ width: 48, opacity: 0.65, textAlign: "right" }}>{def.amountLabel || "Mod"}</span>
                    <input
                      type="range"
                      min={def.amountMin ?? 0}
                      max={def.amountMax ?? def.max}
                      step={def.amountStep ?? def.step}
                      value={cfg.amount ?? def.defaultAmount}
                      title={`${def.amountLabel || "Mod"}: ${cfg.amount ?? def.defaultAmount}`}
                      onChange={(e) => onUpdateFx(def.id, { amount: parseFloat(e.target.value) })}
                      style={{ flex: 1, margin: 0 }}
                    />
                    {def.amountLabel === "Beats" && (
                      <span style={{ width: 22, opacity: 0.75, textAlign: "right" }}>
                        {cfg.amount ?? def.defaultAmount}b
                      </span>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {tab === "sim" && (
          <>
            <div style={STYLES.sectionCard}>
              <span style={{ color: "#94a3b8", textTransform: "uppercase", fontSize: 10 }}>
                Offline Groove Simulator [Space]
              </span>
              <div style={STYLES.row}>
                <button
                  type="button"
                  style={{
                    ...STYLES.btn,
                    flex: 1,
                    borderColor: snap.simRunning ? "#22c55e" : "#475569",
                  }}
                  onClick={() => sim.toggle()}
                >
                  {snap.simRunning ? "■ Stop Simulator" : "▶ Start Techno Groove"}
                </button>
              </div>
              <div style={{ ...STYLES.row, justifyContent: "space-between" }}>
                <span>BPM ({sim.bpm})</span>
                <input
                  type="range"
                  min={70}
                  max={175}
                  step={1}
                  value={sim.bpm}
                  onChange={(e) => sim.setBpm(Number(e.target.value))}
                  style={{ flex: 1, margin: 0 }}
                />
              </div>
            </div>

            <div style={STYLES.sectionCard}>
              <span style={{ color: "#94a3b8", textTransform: "uppercase", fontSize: 10 }}>Manual Trigger Pads</span>
              <div style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: 6 }}>
                {DEFAULT_SIM_SLOTS.map((slot) => (
                  <button
                    key={slot.instrument}
                    type="button"
                    style={{
                      ...STYLES.btn,
                      padding: "10px 6px",
                      borderColor: slot.color,
                      color: "#f8fafc",
                    }}
                    onClick={() => sim.triggerManual(slot.instrument)}
                  >
                    {slot.name}
                  </button>
                ))}
              </div>
            </div>
          </>
        )}
      </div>

      {/* Hotkeys Footer */}
      <div
        style={{
          padding: "6px 10px",
          borderTop: "1px solid rgba(255,255,255,0.08)",
          fontSize: 10,
          color: "#64748b",
          display: "flex",
          justifyContent: "space-between",
        }}
      >
        <span>1-{SCENE_PRESETS.length} Scene · C Cam · M Mat · D HUD</span>
        <span>F Fullscreen · Space Sim</span>
      </div>
    </aside>
  );
}
