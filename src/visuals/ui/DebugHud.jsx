/**
 * DebugHud — 3D Stage settings & live debug overlay backed by the shared
 * `<wam-visual-hud>` Web Component (`Stream` sync panel, `Stage`, `FX`, `Sim`).
 */
import React, { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { MODULATION_RULES } from "../engine/visual-bus.js";
import { VISUAL_MODULES, defaultModuleForInstrument } from "../modules/registry.js";
import { SCENE_PRESETS } from "../scenes/registry.js";
import { FX_DEFINITIONS } from "../fx/registry.js";
import { CAMERA_MODES } from "../camera/CameraDirector.jsx";
import "./visual-hud.js";
import "../../web-audio/ui/slider.js";

function WamSliderField({ param, label, min, max, step, value, onChange, unit = "" }) {
  const ref = useRef(null);
  const cbRef = useRef(onChange);
  cbRef.current = onChange;

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const onInput = (e) => cbRef.current?.(Number(e.detail.value));
    el.addEventListener("slider-input", onInput);
    return () => el.removeEventListener("slider-input", onInput);
  }, []);

  useEffect(() => {
    const el = ref.current;
    if (el && !el.editing && !el.dragging) el.value = value;
  }, [value]);

  return (
    <wam-slider
      ref={ref}
      size="xs"
      param={param}
      label={label}
      min={String(min)}
      max={String(max)}
      step={String(step)}
      unit={unit}
      value={String(value)}
      style={{ flex: 1, minWidth: 0 }}
    />
  );
}

const STYLES = {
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
  const hudRef = useRef(null);
  const [portals, setPortals] = useState({ stage: null, fx: null });
  const [slots, setSlots] = useState(() => bus.slots);
  const [slotEnergies, setSlotEnergies] = useState({});

  const extraTabs = useMemo(
    () => [
      { id: "stage", label: "Stage" },
      { id: "fx", label: "FX" },
    ],
    [],
  );

  useEffect(() => {
    const el = hudRef.current;
    if (!el) return;
    el.configure({
      title: "WAM // VISUALS",
      bus,
      sync,
      sim,
      visible,
      extraTabs,
      hotkeysLeft: `1-${SCENE_PRESETS.length} Scene · C Cam · M Mat · D HUD`,
      hotkeysRight: "F Fullscreen · Space Sim",
      onToggleVisible,
      onToggleFullscreen,
    });
    const stageEl = el.getTabContainer("stage");
    const fxEl = el.getTabContainer("fx");
    setPortals((prev) => (prev.stage === stageEl && prev.fx === fxEl ? prev : { stage: stageEl, fx: fxEl }));
  }, [bus, sync, sim, visible, extraTabs, onToggleVisible, onToggleFullscreen]);

  // Sample per-slot routing meters at 15Hz ONLY while HUD is open
  useEffect(() => {
    if (!visible) return;
    const sample = () => {
      const nextEnergies = {};
      for (const s of bus.slots) {
        const key = String(s.id ?? `slot:${s.slot}`);
        nextEnergies[key] = bus.getSignalForSlot(s.id ?? `slot:${s.slot}`)?.energy ?? 0;
      }
      setSlots([...bus.slots]);
      setSlotEnergies(nextEnergies);
    };
    sample();
    const id = setInterval(sample, 65);
    return () => clearInterval(id);
  }, [bus, visible]);

  return (
    <>
      <wam-visual-hud ref={hudRef} />
      {portals.stage &&
        createPortal(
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
              {slots.map((slot, idx) => {
                const key = String(slot.id ?? `slot:${slot.slot ?? idx}`);
                const selectedMod = slotOverrides[key] || defaultModuleForInstrument(slot.instrument);
                const energy = Math.min(1, slotEnergies[key] ?? 0);
                const isOff = !!slotOverrides[`${key}:off`];
                return (
                  <div key={key} style={{ display: "flex", flexDirection: "column", gap: 3, opacity: isOff ? 0.45 : 1 }}>
                    <div style={{ ...STYLES.row, justifyContent: "space-between" }}>
                      <label style={{ ...STYLES.row, margin: 0, cursor: "pointer" }} title="Show / hide this visual">
                        <input
                          type="checkbox"
                          checked={!isOff}
                          onChange={(e) => onChangeSlotModule(`${key}:off`, !e.target.checked)}
                          style={{ margin: 0 }}
                        />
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
                      </label>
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
          </>,
          portals.stage,
        )}

      {portals.fx &&
        createPortal(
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
                    <WamSliderField
                      param={`${def.id}-base`}
                      label={def.baseLabel || "Base"}
                      min={def.min}
                      max={def.max}
                      step={def.step}
                      value={cfg.base ?? def.defaultBase}
                      onChange={(v) => onUpdateFx(def.id, { base: v })}
                    />
                    <WamSliderField
                      param={`${def.id}-amount`}
                      label={def.amountLabel || "Mod"}
                      min={def.amountMin ?? 0}
                      max={def.amountMax ?? def.max}
                      step={def.amountStep ?? def.step}
                      value={cfg.amount ?? def.defaultAmount}
                      unit={def.amountLabel === "Beats" ? "b" : ""}
                      onChange={(v) => onUpdateFx(def.id, { amount: v })}
                    />
                  </div>
                </div>
              );
            })}
          </div>,
          portals.fx,
        )}
    </>
  );
}
