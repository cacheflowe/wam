/**
 * Plain-English instrument guides explaining how each synthesizer, drum voice,
 * sampler, or processor works under the hood, its signal flow, and which controls
 * to reach for first when dialing in sounds.
 */

export const INSTRUMENT_GUIDES = Object.freeze({
  kick: Object.freeze({
    summary: "Punchy synthesized bass drum with a 2-stage pitch drop, chest hold, click transient, and drive.",
    signalFlow: "Pitch Env → Body Osc (Sine/Tri/FM) + Sub Warmth + Click → Drive → Tone LP → Out",
    howItWorks:
      "A drum kick is really a fast downward pitch sweep: it starts high for the snap, drops to the Sub frequency for the boom, and holds briefly at peak weight before decaying. Blending a short bandpass Click and gentle Drive helps the low end cut cleanly through small speakers.",
    tryFirst: [
      "Dial Start, Sub, and Sweep together to set the punchiness vs. deep boom.",
      "Push Punch up for a fatter chest-thump hold before the tail fades.",
      "Raise Click and Drive slightly so the kick stays audible on laptop/phone speakers.",
    ],
  }),

  hihat: Object.freeze({
    summary: "Metallic cymbal & shaker generator built from 6-oscillator inharmonic banks and noise.",
    signalFlow: "6-Osc Metal Bank + Noise → Spread/Filter → Attack/Closed-Open Choke → Crisp → Out",
    howItWorks:
      "Instead of using regular musical notes, analog hi-hats smash 6 detuned oscillators together at dissonant frequency ratios alongside filtered noise. Short Closed decays tick tightly while Open hits choke cleanly the moment the next hat strikes.",
    tryFirst: [
      "Switch Circuit between 808, 909, FM, Bell, and Lo-Fi for totally different metal textures.",
      "Nudge Attack up slightly to turn crisp ticks into soft brushed shakers.",
      "Sweep Freq and Crisp to place the sheen above or tucked behind your snare.",
    ],
  }),

  snare: Object.freeze({
    summary: "Dual-layer snare, clap, and rim synthesizer combining a tuned drum shell with snare wire noise.",
    signalFlow: "Dual Shell Body (1:Overtone) + 4-Tap Clap / Noise Wires → Snap → Drive → Out",
    howItWorks:
      "Acoustic snares are two sounds in one: a fast-dropping drum-head tone (Body) plus crispy metal snare wires (Noise) underneath. Switching Mode to Clap delays the noise bursts across four staggered micro-taps to mimic handclaps.",
    tryFirst: [
      "Balance Body and Noise Mix — more Tone gives 808/tom thump, more Noise gives crisp snap.",
      "Try Mode (Snare / Clap / Rim / FM) and tweak Overtone for ringing steel shells.",
      "Raise Buzz and Snap to add snare-wire rattle and initial stick crack.",
    ],
  }),

  acid: Object.freeze({
    summary: "Classic TB-303-style monophonic acid bass with biting filter resonance, accent, and slides.",
    signalFlow: "Saw/Square (+ Unison) → Resonant Lowpass (+ Filter Env & LFO) → Distortion → Out",
    howItWorks:
      "One thick sawtooth or square oscillator runs through a steeply resonant lowpass filter where Resonance emphasizes the cutoff frequency until it chirps and squelches. Accent steps boost loudness and kick the filter envelope harder for classic acid bubbles.",
    tryFirst: [
      "Keep Cutoff low, raise Resonance + Env Mod, and adjust Decay for classic 303 squelches.",
      "Raise Portamento and draw accented/tied notes in the sequencer for liquid slides.",
      "Push Distortion to make the resonant peaks scream and growl.",
    ],
  }),

  bass808: Object.freeze({
    summary: "Sub-bass 808 kick and gliding Bass-mode sub that can automatically Follow any other track.",
    signalFlow: "Sine (+ Glide/Pitch Drop + Sub Oct) → Soft Clip → Tone LP → Out",
    howItWorks:
      "In Drum mode it fires classic decaying 808 booms with a fast pitch drop; in Bass mode it turns into a monophonic self-choking sub that follows note length and glides smoothly between pitches. Turning on Follow (and optional Sync Glide) lets it lock underneath Neuro Bass, FM, or any synth automatically.",
    tryFirst: [
      "Switch Mode to Bass and raise Glide for clean UK drill / trap / DnB sub slides.",
      "Turn Distortion up a touch so the sub adds warm harmonics without blowing out the low end.",
      "Set Follow to another synth track (with Sync Glide checked) to build an instant layered sub.",
    ],
  }),

  fm: Object.freeze({
    summary: "4-operator Phase Modulation synth for glossy electric pianos, bells, woody plucks, and FM growls.",
    signalFlow: "Op2 (Feedback) / Op4→Op3 → Carrier Ops → Pitch/Env → Sub → Voice Drive → LP Filter → Out",
    howItWorks:
      "Unlike regular synths that start bright and filter frequencies away, FM uses fast hidden oscillators (Modulators) to twist the pitch/phase of the main audible oscillator (Carrier). Low Mod Index yields pure sine keys; turning Mod Ratio, Op3, and M.Dec shapes glassy DX tines, woody marimbas, or metallic bass snarls.",
    tryFirst: [
      "Switch Algo (2op / Stack / Tine / Dual) — Tine adds a crisp bell transient on keys; Stack thickens bass.",
      "Sweep Mod Index and M.Dec together to hear bright metallic overtones bloom and settle.",
      "Keep Mode on Modern + Ratio Snap Harmonic for musical tones; raise Feedback for analog grit.",
    ],
  }),

  mono: Object.freeze({
    summary: "Classic single-note subtractive synthesizer with stereo unison, sub oscillator, filter ADSR, and glide.",
    signalFlow: "Unison Oscs + Center Sub → Multi-Mode Filter (+ Filter ADSR & LFO) → Drive → Out",
    howItWorks:
      "Thick detuned oscillators and a centered sub oscillator feed a resonant multi-mode filter (LP/HP/BP/Notch) shaped by its own Filter ADSR envelope. One note plays at a time so overlapping steps slide cleanly via Glide.",
    tryFirst: [
      "Raise Voices (2–6) and Spread for wide unison leads, or keep 1 voice + Sub for punchy bass.",
      "Use Cutoff, Env Amt, and F.Dec to sculpt plucky stabs or slow filter sweeps.",
      "Push LFO Depth with Dest set to Filter or Pitch for rhythmic wobble or vibrato.",
    ],
  }),

  pad: Object.freeze({
    summary: "Lush polyphonic chord and atmosphere synth with dual-oscillator chorus spread and sub warmth.",
    signalFlow: "Dual Stereo-Detuned Oscs + Root Sub Warmth → Amp ADSR → Out",
    howItWorks:
      "Each note triggers a pair of oscillators slightly detuned and panned left/right (plus a gentle root-note sub-octave underneath), letting multi-note chords bloom slowly into wide ambient beds and retro washes.",
    tryFirst: [
      "Increase Attack and Release for slow, breathing ambient swells.",
      "Nudge Spread and Width up so detuned chord voices wrap wide across stereo.",
      "Raise Warmth to anchor airy triangle/sine chords with a subtle sub octave.",
    ],
  }),

  poly: Object.freeze({
    summary: "Flagship dual-oscillator polyphonic synth with 12/24dB ladder filter, dual LFOs, and chord support.",
    signalFlow: "Osc A + Osc B (+ Sub + Noise + Unison) → Drive → 12/24dB Filter → Dual LFOs → Out",
    howItWorks:
      "Two independent detuneable oscillators (plus Sub, Noise, and Unison) run through pre-filter analog drive into a switchable 2-pole/4-pole resonant filter with dedicated Filter ADSR, Key Track, pitch punch, and two independent LFOs.",
    tryFirst: [
      "Offset Osc B by +7 or +12 semitones (B Semi) and detune slightly for rich stacked chords.",
      "Toggle filter slope (12dB vs 24dB) and sweep Cutoff + Env Amt for bright keys vs warm brass.",
      "Add slow LFO modulation to filter cutoff or pitch for classic analog drift.",
    ],
  }),

  modal: Object.freeze({
    summary: "Physical modeling Resonator simulating plucked strings, struck plates/bells, and bowed instruments.",
    signalFlow: "Exciter (Pluck/Mallet/Noise/Bow) → Tuned Waveguide or 12-Mode Resonant Bank → Symp → Out",
    howItWorks:
      "Instead of standard oscillators, a tiny Pluck/Mallet/Bow impulse rings inside a mathematical model of an acoustic body: String simulates vibrating strings, Modal rings 12 coupled wood/membrane/glass resonances, and Bowed scrapes continuously like a cello. Tone Lock forces inharmonic acoustic partials onto concert pitch so you can play it like a melodic synth.",
    tryFirst: [
      "Switch Model (String / Modal / Bowed) and toggle Tone Lock (synth pitch vs raw percussion).",
      "Sweep Structure in Modal mode to morph from wood → tabla membrane → marimba → glass bell.",
      "Move Position toward 0.5 for hollow woodiness or toward 0.08 for nasal, harp-like bite.",
    ],
  }),

  westcoast: Object.freeze({
    summary: "Wavefolder + Vactrol LPG synthesizer that builds complex harmonics up from pure waves.",
    signalFlow: "Mod Osc → Principal Osc (Sine/Tri) → 2x Wavefolder → Cytomic Vactrol LPG (Tone + Amp Env) → Out",
    howItWorks:
      "East Coast synths start bright and subtract frequencies with a filter; Wavefolder does the opposite (West Coast / Buchla style): it starts with a pure Sine or Triangle and folds the waveform back over itself (Fold + Sym) to erupt into glassy, vocal harmonics, then tames it through an organic Low-Pass Gate. Tone Env drives the timbre progression (Fold/FM/LPG) independently from the Amp Env volume.",
    tryFirst: [
      "Sweep Fold and Sym (asymmetry) while holding notes to hear glassy, vocal overtones unfold.",
      "Adjust Ring (Vactrol ring-out) vs Tone Env (T.Dec / T.Sus) for snappy plucks or rubbery decays.",
      "Dial subtle FM Index / FM Ratio for woody kalimba pings or aggressive metallic snarls.",
    ],
  }),

  neuro: Object.freeze({
    summary: "Frequency-split Neurofunk & Reese bass with clean mono sub and a Z-Plane Filter → Drive → Filter sandwich.",
    signalFlow: "Clean Mono Sub || Mid Oscs → Split HPF → Z-Filter A → Drive → Z-Filter B (+ Morph ADSR & LFO) → Out",
    howItWorks:
      "Classic Virus-era DnB basses work by splitting frequencies: a pure Sub stays dead-center mono, while the mids above Split Hz pass through a Z-Plane sandwich (Filter A shapes the sound, Mackie/Fuzz Drive invents crunchy harmonics, and Filter B carves moving notches, formants, phasers, or combs). Morph Env (M.Dest, M.Atk/Dec/Sus/Rel) and BPM-synced LFO can evolve Z-Plane cutoff, Grit & Drive bloom, LFO speed/fade-in, or bring the growl in behind an instant sub via Mid Swell.",
    tryFirst: [
      "Pick M.Dest (All, Grit+Drv, LFO Rate, or LFO Fade) and raise M.Atk/M.Dec with held Gate notes to hear multi-stage growl evolution.",
      "Raise Mid Swell to keep the mono Sub punchy on beat 1 while the snarling midrange blooms in after it.",
      "Switch Z-Mode (LP+Notch, Dual Notch, Formant, BP+Comb, Phaser) and lock LFO Sync to 1/2 or 1/8 for rolling movement.",
    ],
  }),

  blipfx: Object.freeze({
    summary: "Procedural retro SFX and glitch synthesizer baking pitch-swept waveforms, FM, and bit-crush.",
    signalFlow: "Waveform Osc + Pitch/Jump Sweep + FM/Noise → Tremolo → Bitcrush & Shape → Out",
    howItWorks:
      "Designed for zaps, risers, glitches, and arcade percussive hits, it bakes an entire pitch-swept, modulated, bit-crushed buffer from randomized or curated parameters—giving instant sci-fi transitions and weird ear candy.",
    tryFirst: [
      "Click Generate/Breed in Preset Lab (or Randomize) to discover instant arcade zaps and risers.",
      "Lock sections you like while mutating pitch sweep or crunch for endless variations.",
      "Try long decays with Repeat / Tremolo for rhythmic sci-fi textures.",
    ],
  }),

  loop: Object.freeze({
    summary: "BPM-locked breakbeat and loop player with pitch/time-stretch, reverse, and random on-beat jumps.",
    signalFlow: "Sample Loop Buffer → BPM Time-Stretch / Repitch → Jump Grid Slices → Out",
    howItWorks:
      "Plays full audio loops synced tightly to the project clock using either repitch or AudioWorklet time-stretch, automatically jumping to beat-quantized grid slots or reversing chunks for instant jungle and breakbeat variations.",
    tryFirst: [
      "Pick a folder (Breaks, Perc Loops, Vocals) and toggle Time Stretch to keep pitch fixed across BPMs.",
      "Set Jump Grid and nudge Random Chance up slightly for automatic breakbeat fill variations.",
      "Pair a chopped Break loop underneath Neuro Bass and Kick for instant DnB weight.",
    ],
  }),

  slicer: Object.freeze({
    summary: "Step-sequenced breakbeat chopper mapping quantized slices of any loop onto MIDI/sequencer steps.",
    signalFlow: "Loop Waveform → 4/8/16/32 Slice Map (Pitch + Choke + Micro-Fade) → Out",
    howItWorks:
      "Slices a breakbeat into equal tempo-synced hits mapped sequentially from C3 upward, letting you rearrange kicks, snares, and ghost shuffles cleanly in the step sequencer with click-free choke and per-slice reverse.",
    tryFirst: [
      "Load a breakbeat and pick slice count (8 or 16) to isolate individual kicks, snares, and hats.",
      "Re-order step notes in the sequencer to invent new Amen/think-break patterns.",
      "Flip individual steps to Reverse or ratchet subdivisions for glitch fills.",
    ],
  }),

  "video-slicer": Object.freeze({
    summary: "The Break Slicer with a picture: chops a short video clip's audio and jumps the picture to each piece as it plays.",
    signalFlow: "Video Clip → Audio Track Slices / Cue Points (Pitch + Choke + Micro-Fade) → Out; Picture follows each piece",
    howItWorks:
      "Decodes a short clip once (audio plus every frame, kept small), then plays pieces like the Break Slicer. The picture is drawn from the piece playing right now, so ratchets stutter it, reverse plays it backwards and pitch speeds it up. Pieces are equal slices or your own cue points.",
    tryFirst: [
      "Drop a short phone clip (under 20 s) onto the picture and press play: the 1→N pattern plays it straight.",
      "Shuffle step notes or add ratchets and watch the picture stutter with the beat.",
      "Turn on Cues, then double-click the waveform where things happen (a hit, a word, a cut) to make pieces of your own.",
    ],
  }),

  sampler: Object.freeze({
    summary: "Versatile one-shot and chromatic melodic sample player drawing from the shared sample folders.",
    signalFlow: "Loaded Sample Buffer → Chromatic Pitch/Root + Start/Reverse + Env → Out",
    howItWorks:
      "Loads any drum hit, stab, vocal snippet, or texture from your sample library and plays it either as a punchy one-shot drum trigger or transposed chromatically across the keyboard/sequencer.",
    tryFirst: [
      "Browse folders (Kicks, Snares, Hits, Vocals) to drop real acoustic/recorded grit into the mix.",
      "Switch to melodic playback to pitch bass stabs or vocal chops up and down your song scale.",
      "Use Reverse on hits or crashes for instant pre-drop suction transitions.",
    ],
  }),

  granular: Object.freeze({
    summary: "Polyphonic stereo granular cloud synthesizer turning any sample (or chord bed) into evolving clouds.",
    signalFlow: "Stereo Sample Buffer → 48 Overlapping Windowed Grains (Pitch/Width/Shimmer) → LP Filter → Out",
    howItWorks:
      "Instead of playing a sample straight through, Granular chops it into up to 48 tiny windowed micro-grains per second, scattering read position (Spray), stereo panning (Width), octave-up Shimmer, and backward grains. With no sample loaded, a built-in harmonic chord buffer feeds the cloud so it always makes rich sound.",
    tryFirst: [
      "Sweep Position while nudging Spray and Scan to hear different timbral slices smear into pads.",
      "Raise Shimmer and Reverse for sparkling octave halos, or shorten Size + raise Density for glitchy buzzes.",
      "Switch Mode to Drone for endless evolving textures, or play polyphonic chords in Gated mode.",
      "Turn on Freeze and put a slow LFO on Position (MOD) to drift through the sample; Slow Drift does this.",
      "Granulate another track: pick it under Listen to, then turn that track down to keep only the cloud. Hold catches a moment.",
      "Keep it musical: Sync locks grains to the beat, and Scatter to Scale keeps scattered pitches in key.",
    ],
  }),

  vocoder: Object.freeze({
    summary: "Makes a synth talk: one track's voice or rhythm shapes another track's sound.",
    signalFlow: "Voice (Modulator) → 16 Bands → Level of Each ⤳ controls ⤳ Synth (Carrier) → the Same 16 Bands → Out",
    howItWorks:
      "The Vocoder splits a voice (or drums) into 16 frequency bands and measures how loud each one is, many times a second. It splits a synth into the same 16 bands and sets each one to the voice's level. You hear the synth's notes with the voice's words and rhythm, so both tracks have to be playing.",
    tryFirst: [
      "Give it a bright synth: saw chords have sound in every band, so words come through. A soft pad or a sine has little to shape.",
      "Raise Env Hz for clearer words, or lower it for a slow, smeared choir. Too high turns it buzzy.",
      "Move Formant to make the same voice sound bigger or smaller without changing the notes.",
      "If it's quiet, raise Sens for a quiet voice or Car. Boost for a quiet synth. Raise Gate if it hisses between words.",
    ],
  }),
});
