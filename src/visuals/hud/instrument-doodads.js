/**
 * Per-instrument technical SVG doodads for `<hud-visuals-app>`.
 *
 * Each doodad reacts both to instrument triggers/params (`VisualBus` envelope)
 * and has subtle autonomous motion synced to elapsed time / clock phase.
 *
 * Signature: `createInstrumentDoodad(instrumentType, color)` ->
 *   `{ el: SVGSVGElement, kind: string, update(env, clock, dt, elapsed) }`
 */

const SVG_NS = "http://www.w3.org/2000/svg";
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

function svgEl(tag, attrs = {}) {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) {
    node.setAttribute(k, String(v));
  }
  return node;
}

function createDuckDoodad() {
  const svg = svgEl("svg", {
    viewBox: "0 0 120 76",
    class: "hud-doodad-svg hud-doodad-duck",
    "aria-label": "Acid synth duck indicator",
  });

  // Ground datum line + filter scale ticks
  svg.appendChild(
    svgEl("line", {
      x1: 12,
      y1: 68,
      x2: 108,
      y2: 68,
      stroke: "currentColor",
      "stroke-width": "1",
      "stroke-opacity": "0.35",
      "stroke-dasharray": "2 2",
    }),
  );

  // Legs hinge near ground at (50, 68)
  const legs = svgEl("g", { "data-duck-legs": "" });
  legs.appendChild(svgEl("polyline", { points: "44,50 42,68 48,68", fill: "none", stroke: "currentColor", "stroke-width": "1.6" }));
  legs.appendChild(svgEl("polyline", { points: "56,50 58,68 64,68", fill: "none", stroke: "currentColor", "stroke-width": "1.6" }));
  svg.appendChild(legs);

  // Body + neck + head + beak move together on crouch
  const body = svgEl("g", { "data-duck-body": "" });
  body.appendChild(
    svgEl("polygon", {
      points: "20,42 32,33 62,33 70,44 62,53 28,53",
      fill: "currentColor",
      "fill-opacity": "0.14",
      stroke: "currentColor",
      "stroke-width": "1.6",
    }),
  );
  // Technical wing plate
  body.appendChild(
    svgEl("polygon", {
      points: "34,39 54,39 49,48 31,48",
      fill: "none",
      stroke: "currentColor",
      "stroke-width": "1.1",
      "stroke-opacity": "0.7",
    }),
  );

  const head = svgEl("g", { "data-duck-head": "" });
  head.appendChild(
    svgEl("polygon", {
      points: "58,34 65,16 83,16 86,28 73,34",
      fill: "currentColor",
      "fill-opacity": "0.18",
      stroke: "currentColor",
      "stroke-width": "1.6",
    }),
  );
  const eye = svgEl("rect", {
    "data-duck-eye": "",
    x: 75,
    y: 20,
    width: 3,
    height: 3,
    fill: "var(--hud-accent, currentColor)",
  });
  head.appendChild(eye);

  // Split articulated beak hinged at (84, 24)
  const beakTop = svgEl("g", { "data-duck-beak-top": "" });
  beakTop.appendChild(
    svgEl("polygon", {
      points: "84,21 103,20 100,24 84,24",
      fill: "var(--hud-accent, currentColor)",
      "fill-opacity": "0.4",
      stroke: "currentColor",
      "stroke-width": "1.3",
    }),
  );
  const beakBot = svgEl("g", { "data-duck-beak-bot": "" });
  beakBot.appendChild(
    svgEl("polygon", {
      points: "84,24 99,24 96,28 84,27",
      fill: "currentColor",
      "fill-opacity": "0.22",
      stroke: "currentColor",
      "stroke-width": "1.3",
    }),
  );
  head.appendChild(beakTop);
  head.appendChild(beakBot);

  const quackLines = svgEl("g", { "data-duck-quack-lines": "", opacity: "0" });
  quackLines.appendChild(
    svgEl("line", { x1: 106, y1: 18, x2: 114, y2: 13, stroke: "var(--hud-accent, currentColor)", "stroke-width": "1.4" }),
  );
  quackLines.appendChild(
    svgEl("line", { x1: 107, y1: 24, x2: 117, y2: 24, stroke: "var(--hud-accent, currentColor)", "stroke-width": "1.4" }),
  );
  quackLines.appendChild(
    svgEl("line", { x1: 106, y1: 30, x2: 114, y2: 35, stroke: "var(--hud-accent, currentColor)", "stroke-width": "1.4" }),
  );
  head.appendChild(quackLines);

  body.appendChild(head);
  svg.appendChild(body);

  let stance = 0.55;
  let initialized = false;

  return {
    el: svg,
    kind: "duck",
    update(env, clock, dt = 0.016, elapsed = 0) {
      const targetNorm = env?.paramNorm?.cutoff;
      const target = typeof targetNorm === "number" && Number.isFinite(targetNorm) ? clamp(targetNorm, 0, 1) : 0.55;
      if (!initialized || dt >= 0.5) {
        stance = target;
        initialized = true;
      } else {
        stance += (target - stance) * Math.min(1, Math.max(0.05, dt * 12));
      }

      const energy = clamp(Number(env?.energy ?? 0), 0, 1.5);
      const accentE = clamp(Number(env?.accentEnergy ?? 0), 0, 1);
      const quackOpen = clamp(energy * 0.85 + accentE * 0.55, 0, 1.3);

      // Lower cutoff (low stance) -> crouch down toward ground baseline
      const crouch = 1 - stance;
      const bob = Math.sin(elapsed * 2.6 + (clock?.beatPhase ?? 0) * Math.PI * 2) * (0.4 + energy * 1.1);
      const bodyY = crouch * 14 + bob * 0.5;
      const bodyScaleY = 1 - crouch * 0.22;
      const bodyScaleX = 1 + crouch * 0.1;
      const legScaleY = 1 - crouch * 0.58;

      legs.setAttribute("transform", `translate(50 68) scale(1 ${legScaleY.toFixed(3)}) translate(-50 -68)`);
      body.setAttribute(
        "transform",
        `translate(0 ${bodyY.toFixed(2)}) translate(52 52) scale(${bodyScaleX.toFixed(3)} ${bodyScaleY.toFixed(3)}) translate(-52 -52)`,
      );

      const headForward = quackOpen * 4;
      const headPitch = -quackOpen * 5;
      head.setAttribute("transform", `translate(${headForward.toFixed(2)} 0) rotate(${headPitch.toFixed(2)} 70 32)`);
      beakTop.setAttribute("transform", `rotate(${(-quackOpen * 22).toFixed(2)} 84 24)`);
      beakBot.setAttribute("transform", `rotate(${(quackOpen * 26).toFixed(2)} 84 24)`);
      quackLines.setAttribute("opacity", clamp(quackOpen * 1.15, 0, 1).toFixed(2));
      eye.setAttribute("height", accentE > 0.35 ? "1.5" : "3");

      svg.dataset.stance = stance.toFixed(3);
      svg.dataset.quack = quackOpen.toFixed(3);
    },
  };
}

function createPistonDoodad() {
  const svg = svgEl("svg", { viewBox: "0 0 120 76", class: "hud-doodad-svg" });
  svg.appendChild(svgEl("rect", { x: 16, y: 12, width: 88, height: 52, fill: "none", stroke: "currentColor", "stroke-opacity": "0.28", "stroke-width": "1" }));
  const outer = svgEl("rect", { x: 34, y: 18, width: 52, height: 40, fill: "none", stroke: "currentColor", "stroke-width": "1.2", "stroke-opacity": "0.5" });
  const core = svgEl("rect", { x: 46, y: 26, width: 28, height: 24, fill: "var(--hud-accent, currentColor)", "fill-opacity": "0.28", stroke: "currentColor", "stroke-width": "1.6" });
  const barL = svgEl("rect", { x: 20, y: 20, width: 6, height: 36, fill: "currentColor", "fill-opacity": "0.25" });
  const barR = svgEl("rect", { x: 94, y: 20, width: 6, height: 36, fill: "currentColor", "fill-opacity": "0.25" });
  svg.append(outer, core, barL, barR);

  return {
    el: svg,
    kind: "piston",
    update(env, _clock, _dt, elapsed) {
      const e = clamp(Number(env?.energy ?? 0), 0, 1.4);
      const breath = 0.04 * Math.sin(elapsed * 3.1);
      const sCore = 0.72 + e * 0.45 + breath;
      const sOuter = 1 + e * 0.28;
      core.setAttribute("transform", `translate(60 38) scale(${sCore.toFixed(3)}) translate(-60 -38)`);
      outer.setAttribute("transform", `translate(60 38) scale(${sOuter.toFixed(3)}) translate(-60 -38)`);
      const h = (10 + e * 24).toFixed(1);
      const y = (56 - Number(h)).toFixed(1);
      barL.setAttribute("height", h);
      barL.setAttribute("y", y);
      barR.setAttribute("height", h);
      barR.setAttribute("y", y);
    },
  };
}

function createBurstDoodad() {
  const svg = svgEl("svg", { viewBox: "0 0 120 76", class: "hud-doodad-svg" });
  const diamond = svgEl("polygon", { points: "60,14 90,38 60,62 30,38", fill: "currentColor", "fill-opacity": "0.12", stroke: "currentColor", "stroke-width": "1.5" });
  const rays = svgEl("g");
  for (let i = 0; i < 8; i++) {
    const a = (i * Math.PI) / 4;
    rays.appendChild(
      svgEl("line", {
        x1: (60 + Math.cos(a) * 14).toFixed(1),
        y1: (38 + Math.sin(a) * 14).toFixed(1),
        x2: (60 + Math.cos(a) * 32).toFixed(1),
        y2: (38 + Math.sin(a) * 32).toFixed(1),
        stroke: "var(--hud-accent, currentColor)",
        "stroke-width": "1.3",
      }),
    );
  }
  svg.append(diamond, rays);

  return {
    el: svg,
    kind: "burst",
    update(env, _clock, _dt, elapsed) {
      const e = clamp(Number(env?.energy ?? 0), 0, 1.4);
      const rot = (elapsed * 18 + e * 35) % 360;
      const sc = 0.8 + e * 0.42;
      diamond.setAttribute("transform", `translate(60 38) scale(${(1 - e * 0.14).toFixed(3)}) rotate(${(-rot * 0.3).toFixed(1)}) translate(-60 -38)`);
      rays.setAttribute("transform", `translate(60 38) rotate(${rot.toFixed(1)}) scale(${sc.toFixed(3)}) translate(-60 -38)`);
      rays.setAttribute("opacity", clamp(0.28 + e * 0.72, 0.28, 1).toFixed(2));
    },
  };
}

function createCymbalDoodad() {
  const svg = svgEl("svg", { viewBox: "0 0 120 76", class: "hud-doodad-svg" });
  svg.appendChild(svgEl("line", { x1: 60, y1: 10, x2: 60, y2: 66, stroke: "currentColor", "stroke-opacity": "0.3", "stroke-width": "1" }));
  const top = svgEl("polygon", { points: "22,36 60,29 98,36 60,38", fill: "currentColor", "fill-opacity": "0.18", stroke: "currentColor", "stroke-width": "1.4" });
  const bot = svgEl("polygon", { points: "22,40 60,38 98,40 60,47", fill: "currentColor", "fill-opacity": "0.12", stroke: "currentColor", "stroke-width": "1.4" });
  const tick = svgEl("rect", { x: 56, y: 34, width: 8, height: 8, fill: "var(--hud-accent, currentColor)" });
  svg.append(top, bot, tick);

  return {
    el: svg,
    kind: "cymbal",
    update(env, _clock, _dt, elapsed) {
      const e = clamp(Number(env?.energy ?? 0), 0, 1.4);
      const gap = (env?.open ? 7 : 1.5) * e + 0.8 * Math.abs(Math.sin(elapsed * 4));
      const tilt = Math.sin(elapsed * 9) * (1.2 + e * 4);
      top.setAttribute("transform", `translate(0 ${(-gap).toFixed(2)}) rotate(${tilt.toFixed(2)} 60 36)`);
      bot.setAttribute("transform", `translate(0 ${gap.toFixed(2)}) rotate(${(-tilt).toFixed(2)} 60 40)`);
      tick.setAttribute("opacity", clamp(0.2 + e * 0.8, 0.2, 1).toFixed(2));
    },
  };
}

function createWaveDoodad() {
  const svg = svgEl("svg", { viewBox: "0 0 120 76", class: "hud-doodad-svg" });
  svg.appendChild(svgEl("line", { x1: 10, y1: 38, x2: 110, y2: 38, stroke: "currentColor", "stroke-opacity": "0.25", "stroke-width": "1", "stroke-dasharray": "2 2" }));
  const wave = svgEl("polyline", { fill: "none", stroke: "var(--hud-accent, currentColor)", "stroke-width": "1.7" });
  svg.appendChild(wave);

  return {
    el: svg,
    kind: "wave",
    update(env, _clock, _dt, elapsed) {
      const e = clamp(Number(env?.energy ?? 0), 0, 1.4);
      const pitch = clamp(Number(env?.normalizedPitch ?? 0.5), 0, 1);
      const cycles = 1.5 + pitch * 3.5;
      const amp = 4 + e * 18;
      const pts = [];
      for (let i = 0; i <= 24; i++) {
        const u = i / 24;
        const x = 10 + u * 100;
        const y = 38 + Math.sin(u * Math.PI * 2 * cycles + elapsed * 5.2) * amp * Math.sin(u * Math.PI);
        pts.push(`${x.toFixed(1)},${y.toFixed(1)}`);
      }
      wave.setAttribute("points", pts.join(" "));
    },
  };
}

function createRadarDoodad() {
  const svg = svgEl("svg", { viewBox: "0 0 120 76", class: "hud-doodad-svg" });
  svg.appendChild(svgEl("rect", { x: 24, y: 14, width: 72, height: 48, fill: "none", stroke: "currentColor", "stroke-opacity": "0.35", "stroke-width": "1.1" }));
  const cross = svgEl("g");
  cross.appendChild(svgEl("line", { x1: 60, y1: 18, x2: 60, y2: 58, stroke: "currentColor", "stroke-width": "1.3" }));
  cross.appendChild(svgEl("line", { x1: 34, y1: 38, x2: 86, y2: 38, stroke: "currentColor", "stroke-width": "1.3" }));
  const marker = svgEl("rect", { x: 56, y: 34, width: 8, height: 8, fill: "none", stroke: "var(--hud-accent, currentColor)", "stroke-width": "1.5" });
  svg.append(cross, marker);

  return {
    el: svg,
    kind: "radar",
    update(env, _clock, _dt, elapsed) {
      const e = clamp(Number(env?.energy ?? 0), 0, 1.4);
      const deg = (elapsed * 42 + e * 60) % 360;
      const sc = 0.88 + e * 0.45;
      cross.setAttribute("transform", `translate(60 38) rotate(${deg.toFixed(1)}) translate(-60 -38)`);
      marker.setAttribute("transform", `translate(60 38) scale(${sc.toFixed(3)}) translate(-60 -38)`);
    },
  };
}

/**
 * Create an animated SVG doodad appropriate for `instrumentType`.
 * Returns `{ el, kind, update(env, clock, dt, elapsed) }`.
 */
export function createInstrumentDoodad(instrumentType = "unknown", color = null) {
  let doodad;
  if (instrumentType === "acid") {
    doodad = createDuckDoodad();
  } else if (instrumentType === "kick" || instrumentType === "sampler-kicks" || instrumentType === "bass808") {
    doodad = createPistonDoodad();
  } else if (instrumentType === "snare" || instrumentType === "sampler-snares") {
    doodad = createBurstDoodad();
  } else if (instrumentType === "hihat" || instrumentType === "sampler-hits") {
    doodad = createCymbalDoodad();
  } else if (instrumentType === "pad" || instrumentType === "poly" || instrumentType === "mono" || instrumentType === "fm") {
    doodad = createWaveDoodad();
  } else {
    doodad = createRadarDoodad();
  }
  if (color) {
    doodad.el.style.setProperty("--hud-track-color", color);
  }
  return doodad;
}
