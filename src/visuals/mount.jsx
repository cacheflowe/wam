/**
 * Entry mount for `#visuals-app` — full-viewport React Three Fiber Canvas +
 * modular Scene / Post-FX / CameraDirector / DebugHud.
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { Canvas, useFrame } from "@react-three/fiber";
import * as THREE from "three";
import { VisualBus } from "./engine/visual-bus.js";
import { VisualSyncAdapter } from "./engine/sync-adapter.js";
import { MockPerformanceSimulator } from "./engine/mock-simulator.js";
import { SCENE_PRESETS, getScenePreset } from "./scenes/registry.js";
import { createDefaultFxConfig } from "./fx/registry.js";
import FxRack from "./fx/FxRack.jsx";
import CameraDirector, { CAMERA_MODES } from "./camera/CameraDirector.jsx";
import DebugHud from "./ui/DebugHud.jsx";
import VgpuStage from "./vgpu/VgpuStage.jsx";

function StageLoop({ bus, autoCycleBars, onCycleScene }) {
  const lastCycleBar = useRef(-1);

  useFrame((_, delta) => {
    bus.tick(delta);
    if (autoCycleBars > 0 && bus.clock.playing && bus.clock.downbeat) {
      const bar = bus.clock.bar;
      if (bar > 0 && bar !== lastCycleBar.current && bar % autoCycleBars === 0) {
        lastCycleBar.current = bar;
        onCycleScene();
      }
    }
  });
  return null;
}

function readStageUrlOptions() {
  try {
    const p = new URLSearchParams(location.search || "");
    const rawBars = Number(p.get("loopBars"));
    const scene = p.get("scene");
    return {
      exportMode: p.get("export") === "1",
      loopBars: Number.isFinite(rawBars) && rawBars > 0 ? Math.round(rawBars) : 0,
      scene: scene && SCENE_PRESETS.some((s) => s.id === scene) ? scene : null,
      embedded: p.get("embed") === "1" || location.hash.includes("embed"),
    };
  } catch {
    return { exportMode: false, loopBars: 0, scene: null, embedded: false };
  }
}

function VisualsAppRoot({ container }) {
  const urlOpts = useMemo(() => readStageUrlOptions(), []);
  const { bus, sync, sim } = useMemo(() => {
    const b = new VisualBus();
    const s = new VisualSyncAdapter(b);
    const m = new MockPerformanceSimulator(b, s);
    return { bus: b, sync: s, sim: m };
  }, []);

  const [slots, setSlots] = useState(() => bus.slots);
  const [sceneId, setSceneId] = useState(() => urlOpts.scene || SCENE_PRESETS[0].id);
  const [autoCycleBars, setAutoCycleBars] = useState(0);
  const [cameraMode, setCameraMode] = useState("director");
  const [cutBars, setCutBars] = useState(4);
  const [materialMode, setMaterialMode] = useState("auto");
  const [slotOverrides, setSlotOverrides] = useState({});
  const [fxConfig, setFxConfig] = useState(createDefaultFxConfig);
  const [hudVisible, setHudVisible] = useState(() => !(urlOpts.embedded || urlOpts.exportMode));

  useEffect(() => {
    const unsubBus = bus.onStructureChange(() => setSlots([...bus.slots]));
    const unsubSync = sync.onChange((adapter) => {
      const latest = adapter.messages[0];
      if (latest && (latest.source === "ws" || latest.source === "bc" || latest.source === "direct") && sim.running) {
        sim.stop({ preserveClock: true });
      }
    });
    sync.start();
    return () => {
      unsubBus();
      unsubSync();
      sim.dispose();
      sync.dispose();
    };
  }, [bus, sync, sim]);

  const cycleNextScene = useCallback(() => {
    setSceneId((cur) => {
      const idx = SCENE_PRESETS.findIndex((s) => s.id === cur);
      return SCENE_PRESETS[(idx + 1) % SCENE_PRESETS.length].id;
    });
  }, []);

  const toggleFullscreen = useCallback(() => {
    if (!document.fullscreenElement) {
      container.requestFullscreen?.().catch(() => {});
    } else {
      document.exitFullscreen?.().catch(() => {});
    }
  }, [container]);

  useEffect(() => {
    const onKeyDown = (e) => {
      const tag = e.target?.tagName;
      if (tag === "INPUT" || tag === "SELECT" || tag === "TEXTAREA") return;
      const key = e.key.toLowerCase();
      if (key >= "1" && key <= String(SCENE_PRESETS.length)) {
        setSceneId(SCENE_PRESETS[Number(key) - 1].id);
      } else if (key === "d" || key === "h") {
        setHudVisible((v) => !v);
      } else if (key === "c") {
        setCameraMode((cur) => CAMERA_MODES[(CAMERA_MODES.indexOf(cur) + 1) % CAMERA_MODES.length]);
      } else if (key === "m") {
        setMaterialMode((cur) => (cur === "auto" ? "glossy" : cur === "glossy" ? "toon" : "auto"));
      } else if (key === "f") {
        toggleFullscreen();
      } else if (key === " ") {
        e.preventDefault();
        sim.toggle();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [sim, toggleFullscreen]);

  const handleUpdateFx = useCallback((fxId, patch) => {
    setFxConfig((prev) => ({
      ...prev,
      [fxId]: { ...prev[fxId], ...patch },
    }));
  }, []);

  const handleChangeSlotModule = useCallback((slotKey, moduleId) => {
    setSlotOverrides((prev) => ({ ...prev, [slotKey]: moduleId }));
  }, []);

  const activeScene = getScenePreset(sceneId);
  const SceneComponent = activeScene.component;

  const stageDpr = urlOpts.exportMode ? 1 : [1, 2];

  return (
    <div style={{ position: "relative", width: "100%", height: "100%", background: "#050508", overflow: "hidden" }}>
      {activeScene.engine === "vgpu" ? (
        <VgpuStage
          bus={bus}
          scenePreset={activeScene}
          autoCycleBars={autoCycleBars}
          onCycleScene={cycleNextScene}
          onFallbackR3f={() => setSceneId(SCENE_PRESETS[0].id)}
          cameraMode={cameraMode}
          cutBars={cutBars}
          materialMode={materialMode}
          fxConfig={fxConfig}
          dpr={stageDpr}
          loopBars={urlOpts.loopBars}
        />
      ) : (
        <Canvas
          shadows="percentage"
          dpr={stageDpr}
          camera={{ position: [0, 3.1, 9.6], fov: 42, near: 0.1, far: 120 }}
          gl={{ antialias: true, powerPreference: "high-performance", toneMapping: THREE.ACESFilmicToneMapping }}
        >
          <color attach="background" args={["#050508"]} />
          <StageLoop bus={bus} autoCycleBars={autoCycleBars} onCycleScene={cycleNextScene} />
          <CameraDirector bus={bus} mode={cameraMode} cutBars={cutBars} loopBars={urlOpts.loopBars} />
          <SceneComponent bus={bus} slots={slots} slotOverrides={slotOverrides} materialMode={materialMode} />
          <FxRack bus={bus} fxConfig={fxConfig} />
        </Canvas>
      )}

      {!urlOpts.exportMode && (
        <DebugHud
          bus={bus}
          sync={sync}
          sim={sim}
          visible={hudVisible}
          onToggleVisible={() => setHudVisible((v) => !v)}
          sceneId={sceneId}
          onSelectScene={setSceneId}
          autoCycleBars={autoCycleBars}
          onChangeAutoCycleBars={setAutoCycleBars}
          cameraMode={cameraMode}
          onChangeCameraMode={setCameraMode}
          cutBars={cutBars}
          onChangeCutBars={setCutBars}
          materialMode={materialMode}
          onChangeMaterialMode={setMaterialMode}
          slotOverrides={slotOverrides}
          onChangeSlotModule={handleChangeSlotModule}
          fxConfig={fxConfig}
          onUpdateFx={handleUpdateFx}
          onToggleFullscreen={toggleFullscreen}
        />
      )}
    </div>
  );
}

export function mountVisualsApp(container) {
  const root = createRoot(container);
  root.render(<VisualsAppRoot container={container} />);
  return () => root.unmount();
}
