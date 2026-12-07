# Sync Architecture: AppStore as the Inter-App Layer

Status: Partly built (transport sync and the performance stream ship; session-state sync and remote control don't yet)
Owner: Justin Gitlin
Last reviewed: 2026-11-25 (formerly `event-migration-plan.md`)

## Goal

Let other clients observe and control a wam session in real time:
- a second browser as a **remote control**,
- another musician **jamming** on their own UI,
- an external system (e.g. TouchDesigner) **observing** the performance.

The bus is [Oversite `AppStore`](../../.ai/skills/oversite-app-store.md) via either **`AppStoreBroadcast`** (`BroadcastChannel` in [src/site/app-store-broadcast.js](../../src/site/app-store-broadcast.js) for same-browser tabs and embedded iframes with zero server) or **`AppStoreDistributed`** (Oversite WebSocket server for cross-machine sync). Use only the public store API (`set`, `get`, `getData(key).sender`); never bypass it with ad-hoc socket messages.

## Two data flows, opposite requirements

| | **Session state** (the "document") | **Performance stream** (the "pulse") |
|---|---|---|
| Examples | BPM, play/stop, instrument params, patterns, FX, key/scale | note triggers, beat ticks |
| Frequency | Low (when a human edits) | High (~10–50 msg/s while playing) |
| Direction | Bidirectional | Host → observers |
| AppStore call | `set(k, v, true)` (stored + echoed) | `set(k, v, true, null, true)` (sendonly) |

The whole song JSON is never resent. The Oversite server persists the last value per key per channel and replays it on connect, so new clients hydrate without a custom snapshot log.

## Two hard lines

1. **Sample-accurate audio scheduling stays local.** The clock schedules ~100 ms ahead with Web Audio timestamps. AppStore messages are async and carry no audio time, so triggers are scheduled locally and only a **copy** is broadcast.
2. **Events that carry live objects stay `CustomEvent`s.** A DOM node, `AudioNode` or `MIDIAccess` in `detail` can't be serialized. Publish ids instead (see `global/store-keys.js`).

## Two systems, one seam

`CustomEvent`s stay the **intra-app** wiring (e.g. the `knob-input` path in [event-driven-control.md](event-driven-control.md)). AppStore is the **inter-app** layer. A bridge publishes the shared subset of local changes as keys, and applies inbound remote values by calling existing methods (transport setters, `ctrl.fromJSON()`).

**Echo suppression:** the local action (audio, UI) happens immediately; the key is only a sync signal. Applying a remote value must be idempotent: skip it if it matches local state, and never re-broadcast a value you just applied. `TransportSync` in `src/site/sync-bridge.js` is the reference implementation: it tracks the last value per key and tells remote from local with `isRemote(key)`.

## What goes where

| Bucket | Events / state | Sync |
|---|---|---|
| **A: session state** | `controls-change`, `step-change`, `pattern-change`, `solo-change`, `source-change`, `transport-scale-change`, `transport-play`/`-stop`, `arrangement-load` | Stored, bidirectional. Publish the resulting value, not the event. |
| **B: performance stream** | `wam-trigger`, beat ticks (`step-active` is covered by the beat) | `trigger`, `transport.beat`, `instruments.list`, host → observers |
| **C: local only** | `wam-instrument-focus(-change)`, `instrument-bus-update`, `midi-access-ready`, `midi-input-change`, `knob-input`/`slider-input`, `wam-control-input`/`wam-command`/`wam-binding-feedback`, `wam-midi-message`, `controls-error` | Never. These carry live objects or are local input; their effects surface through A. |
| **D: remote-control UI** | focused instrument (`FOCUS_INSTRUMENT_ID`), open drawer (`DRAWER_OPEN_ID`), visualizer mode | Only when the peer's role is `control`. MIDI device selection is never synced (per-client hardware). |

## Roles

Set in the Sync drawer or with `?role=`; defined in `src/site/sync-manager.js`.

- **host** (default): plays the audio, is the source of truth, publishes B.
- **jam**: plays its own audio in loose sync (shared BPM, downbeat, patterns). Cross-machine audio can't be sample-locked; network latency is far larger than audio timing.
- **control**: drives and mirrors the host's UI (A + B + D).
- **observer**: listens only (B).

## Status

| Phase | State |
|---|---|
| 0: Opt-in distributed store | **Done.** `src/site/sync-manager.js` and the playground's ⇄ Sync drawer (server, channel, role, name, auth key; live reconnect). Local `AppStore` stays the default. |
| 1: Transport play/stop + BPM | **Done.** `TransportSync` in `src/site/sync-bridge.js`, opt-in. |
| 2: Session state (bucket A) | Not started. Plan: per-instrument sub-blobs (`params` / `steps` / `patternParams` / `fx`), plus add/remove/reorder via `instruments.list`. |
| 3: Role gating + control surface (D) | Not started. The playground writes `FOCUS_INSTRUMENT_ID` / `DRAWER_OPEN_ID` locally; nothing gates or applies them remotely yet. |
| 4: Performance stream (B) | **Done.** `global/performance-stream.js`; wire contract in [../references/performance-stream.md](../references/performance-stream.md). |
| 5: Remote co-play (loose sync) | Stretch. |

## Decisions and open questions

- **Trigger key shape:** resolved. One `trigger` key with `slot` / `instrument` / `color` in the payload, plus `instruments.list` for layout, so consumers subscribe once.
- **Stream keys are `store: true`** so they're ordinary subscribable keys on every client. The cost is one stale replay on connect.
- **Solo and source:** treated as shared (they're in `toJSON()`). Revisit if a jammer wants independent solos.
- **Should a jammer follow the host's stop,** or only a control? Undecided.
- **Bridge location:** the playground for now; generalize to `src/site/app.js` once session state syncs.
