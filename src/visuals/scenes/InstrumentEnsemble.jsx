/**
 * InstrumentEnsemble — Maps live `slots` (or default starter layout if empty)
 * onto clean architectural stage positions using the user's module routing overrides.
 */
import React from "react";
import { DEFAULT_SIM_SLOTS } from "../engine/mock-simulator.js";
import { defaultModuleForInstrument, getVisualModule } from "../modules/registry.js";

const STAGE_POSITIONS = {
  "kick-monolith": [0, 0, 0],
  "snare-shards": [-3.4, 1.75, -0.4],
  "hihat-sparks": [0, 3.35, 0],
  "bass-ribbon": [0, 0, -2.9],
  "harmonic-rings": [0, 2.2, 0],
  "sampler-glyphs": [3.4, 1.65, -0.4],
};

export default function InstrumentEnsemble({ bus, slots, slotOverrides = {} }) {
  const activeSlots = slots.length ? slots : DEFAULT_SIM_SLOTS;

  return (
    <group>
      {activeSlots.map((slot, idx) => {
        const key = String(slot.id ?? `slot:${slot.slot ?? idx}`);
        const modId = slotOverrides[key] || defaultModuleForInstrument(slot.instrument);
        if (slotOverrides[`${key}:off`]) return null;
        const modDef = getVisualModule(modId);
        if (!modDef) return null;
        const Comp = modDef.component;
        const basePos = STAGE_POSITIONS[modId] || [((idx % 5) - 2) * 1.8, 1.2, -1.2];
        // Slight lateral offset only if two slots map to the exact same visual module
        const dupIndex = activeSlots
          .slice(0, idx)
          .filter((prev, pIdx) => (slotOverrides[String(prev.id ?? `slot:${prev.slot ?? pIdx}`)] || defaultModuleForInstrument(prev.instrument)) === modId)
          .length;
        const pos = dupIndex === 0 ? basePos : [basePos[0] + dupIndex * 1.35, basePos[1], basePos[2] - dupIndex * 0.6];

        return (
          <Comp
            key={key}
            bus={bus}
            slotId={slot.id ?? `slot:${slot.slot}`}
            instrumentType={slot.instrument}
            color={slot.color || "#ffffff"}
            position={pos}
          />
        );
      })}
    </group>
  );
}
