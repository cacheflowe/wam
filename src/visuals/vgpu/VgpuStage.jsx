/**
 * VgpuStage — Full-viewport WebGPU stage host for scenes with `engine: "vgpu"`.
 * Shares VisualBus, CameraDirector modes, Material Inversion, Auto-Cycle, MirrorGate,
 * and FxRack settings seamlessly with R3F scenes while tearing down GPU resources cleanly.
 */
import React, { useEffect, useRef, useState } from "react";
import { MirrorGate } from "../fx/mirror-gate.js";
import { createCameraState, packObsidianUniforms } from "./obsidian-uniforms.js";

export default function VgpuStage({
  bus,
  scenePreset,
  autoCycleBars,
  onCycleScene,
  onFallbackR3f,
  cameraMode,
  cutBars,
  materialMode,
  fxConfig,
  dpr = [1, 2],
  loopBars = 0,
}) {
  const canvasRef = useRef(null);
  const [errorMsg, setErrorMsg] = useState(null);

  const liveRef = useRef({
    autoCycleBars,
    onCycleScene,
    cameraMode,
    cutBars,
    materialMode,
    fxConfig,
    loopBars,
  });
  liveRef.current = {
    autoCycleBars,
    onCycleScene,
    cameraMode,
    cutBars,
    materialMode,
    fxConfig,
    loopBars,
  };

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return undefined;

    if (typeof navigator === "undefined" || !navigator.gpu) {
      setErrorMsg("WebGPU is not available in this browser or context.");
      return undefined;
    }

    let cancelled = false;
    let gpu = null;
    let canvasSurface = null;
    let scene = null;
    let loopHandle = null;
    let unsubResize = null;

    const mirrorGate = new MirrorGate();
    const camState = createCameraState();

    (async () => {
      try {
        setErrorMsg(null);
        const vgpu = await import("vgpu");
        const mod = await scenePreset.loader();
        if (cancelled) return;

        gpu = await vgpu.init();
        if (cancelled) {
          gpu.dispose();
          return;
        }

        if (typeof gpu.onError === "function") {
          gpu.onError((err) => {
            if (!cancelled) {
              setErrorMsg(err?.message || String(err));
            }
          });
        }

        canvasSurface = vgpu.surface(gpu, canvas, {
          dpr,
          autoResize: true,
          clearColor: [0, 0, 0, 1],
          label: `wam.${scenePreset.id}`,
        });

        const createScene = mod.createObsidianGlassScene || mod.default;
        scene = await createScene(gpu, canvasSurface, { api: vgpu });
        if (cancelled) {
          scene.dispose?.();
          canvasSurface.dispose?.();
          gpu.dispose();
          return;
        }

        unsubResize = canvasSurface.onResize?.((ev) => {
          scene?.resize?.(ev.width, ev.height);
        });

        let lastNow = performance.now();
        let elapsedSec = 0;
        let lastCycleBar = -1;

        loopHandle = vgpu.frameLoop(gpu, (f) => {
          const now = performance.now();
          const delta = Math.max(0.001, Math.min(0.05, (now - lastNow) / 1000));
          lastNow = now;
          elapsedSec += delta;

          bus.tick(delta, now);

          const cur = liveRef.current;
          if (cur.autoCycleBars > 0 && bus.clock.playing && bus.clock.downbeat) {
            const bar = bus.clock.bar;
            if (bar > 0 && bar !== lastCycleBar && bar % cur.autoCycleBars === 0) {
              lastCycleBar = bar;
              cur.onCycleScene?.();
            }
          }

          const mirrorState = mirrorGate.update(bus, cur.fxConfig?.mirror || { enabled: false }, { now });
          const [w, h] = canvasSurface.size;

          const uniformValues = packObsidianUniforms(bus, {
            timeSec: elapsedSec,
            dt: delta,
            width: w,
            height: h,
            materialMode: cur.materialMode,
            cameraMode: cur.cameraMode,
            cutBars: cur.cutBars,
            fxConfig: cur.fxConfig,
            mirrorState,
            camState,
            loopBars: cur.loopBars,
          });

          scene.render(f, uniformValues);
        });
      } catch (err) {
        if (!cancelled) {
          setErrorMsg(err?.message || "Failed to initialize WebGPU scene.");
        }
      }
    })();

    return () => {
      cancelled = true;
      try {
        loopHandle?.stop?.();
      } catch {}
      try {
        unsubResize?.();
      } catch {}
      try {
        scene?.dispose?.();
      } catch {}
      try {
        canvasSurface?.dispose?.();
      } catch {}
      try {
        gpu?.dispose?.();
      } catch {}
    };
  }, [bus, scenePreset]);

  return (
    <div style={{ position: "relative", width: "100%", height: "100%", background: "#030407" }}>
      <canvas
        ref={canvasRef}
        style={{ display: "block", width: "100%", height: "100%" }}
      />
      {errorMsg && (
        <div
          style={{
            position: "absolute",
            inset: 0,
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            justifyContent: "center",
            gap: 12,
            background: "rgba(5, 6, 10, 0.92)",
            color: "#e2e8f0",
            fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace",
            fontSize: 12,
            padding: 24,
            textAlign: "center",
          }}
        >
          <div style={{ textTransform: "uppercase", letterSpacing: "0.08em", color: "#94a3b8" }}>
            WebGPU Unavailable ({scenePreset?.label})
          </div>
          <div style={{ maxWidth: 480, opacity: 0.8 }}>{errorMsg}</div>
          {onFallbackR3f && (
            <button
              type="button"
              onClick={onFallbackR3f}
              style={{
                background: "#141722",
                color: "#f8fafc",
                border: "1px solid #475569",
                borderRadius: 4,
                padding: "6px 12px",
                cursor: "pointer",
                font: "inherit",
              }}
            >
              Switch to [1] Obsidian Core (R3F)
            </button>
          )}
        </div>
      )}
    </div>
  );
}
