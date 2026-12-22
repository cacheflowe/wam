/**
 * MediaSessionBridge — lets the OS treat a Web Audio app like a media player:
 * lock-screen / Control Center "Now Playing" info, hardware and lock-screen
 * play / pause / next / previous, and (on iOS) audio that keeps playing when
 * the page is backgrounded or the phone is locked.
 *
 *   const media = new MediaSessionBridge(ctx, {
 *     onPlay, onStop, onNext, onPrev,        // lock-screen / hardware actions
 *     artwork: [{ src: "/images/icon.png", sizes: "128x128", type: "image/png" }],
 *   });
 *   transport.connect(media.input);          // instead of ctx.destination
 *   media.setTitle("Song name");
 *   media.setPlaying(true);                  // call from the play gesture
 *
 * Why the <audio> element: iOS only gives a page a media session (Now Playing,
 * background playback) when an HTMLMediaElement is playing. Plain Web Audio to
 * ctx.destination gets neither and is suspended when the phone locks. So on
 * iOS the master goes ctx → MediaStreamDestination → hidden <audio>. Elsewhere
 * it stays direct (lowest latency); the metadata and action handlers still
 * apply where the browser shows them.
 *
 * Until the element has started playing (it needs a user gesture), audio goes
 * direct so jamming before the first Play still sounds. The element is never
 * paused afterwards: pausing it would silence live jamming while the transport
 * is stopped. `playbackState` tells the OS whether we are "playing".
 *
 * The element route can be turned off per device (Setup → Background in the
 * playground; `getBackgroundAudio()` / `setBackgroundAudio()` here): sound then
 * always goes direct, and stops when the phone locks.
 *
 * Route override for testing: `?mediaRoute=element` or `?mediaRoute=direct`.
 */

/** True on iPhone / iPad (iPadOS reports itself as a Mac with touch). */
export function isIOS() {
  if (typeof navigator === "undefined") return false;
  return /iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
}

/** "element" | "direct" from ?mediaRoute=, else null. */
function routeOverride() {
  try {
    const v = new URLSearchParams(globalThis.location?.search ?? "").get("mediaRoute");
    return v === "element" || v === "direct" ? v : null;
  } catch {
    return null;
  }
}

/** localStorage key: "0" = background playback off (per device, not per song). */
export const BACKGROUND_AUDIO_STORAGE_KEY = "wam_background_audio";

/** Does this device use the element route at all? (Elsewhere the setting does nothing.) */
export function backgroundAudioAvailable() {
  const override = routeOverride();
  return override ? override === "element" : isIOS();
}

/** The saved "keep playing when locked" preference (default on). */
export function getBackgroundAudio() {
  try {
    return globalThis.localStorage?.getItem?.(BACKGROUND_AUDIO_STORAGE_KEY) !== "0";
  } catch {
    return true;
  }
}

/** Save the preference. Apply it to a live bridge with `bridge.setBackground(on)`. */
export function setBackgroundAudio(on) {
  try {
    globalThis.localStorage?.setItem?.(BACKGROUND_AUDIO_STORAGE_KEY, on ? "1" : "0");
  } catch {}
  return !!on;
}

export class MediaSessionBridge {
  /**
   * @param {AudioContext} ctx
   * @param {object} [opts]
   * @param {() => void} [opts.onPlay]
   * @param {() => void} [opts.onStop]   also used for "pause"
   * @param {() => void} [opts.onNext]
   * @param {() => void} [opts.onPrev]
   * @param {string} [opts.artist="WAM"]
   * @param {MediaImage[]} [opts.artwork]
   * @param {boolean} [opts.useElement]  route through an <audio> element (default: iOS, unless turned off)
   */
  constructor(ctx, opts = {}) {
    this.ctx = ctx;
    this._opts = opts;
    this._title = "";
    this._playing = false;
    this._input = ctx.createGain();
    this._route = null;
    this._elementStarted = false;

    const override = routeOverride();
    const wanted = override === "direct" ? false : (opts.useElement ?? (backgroundAudioAvailable() && getBackgroundAudio()));
    this.useElement = false;
    if (wanted) this._enableElement();
    this._setRoute("direct");
    this._watchOutput();

    // iOS 16.4+: play as media ("playback" category) — ignores the silent switch
    // and is the category the OS lets continue in the background.
    try {
      if (navigator.audioSession) navigator.audioSession.type = "playback";
    } catch {}

    this._installHandlers();
    this._syncMetadata();
  }

  /** Connect the master bus here instead of ctx.destination. */
  get input() {
    return this._input;
  }

  /** Current output route: "direct" (ctx.destination) or "element" (<audio>). */
  get route() {
    return this._route;
  }

  setTitle(title) {
    const t = title || "";
    if (t === this._title) return;
    this._title = t;
    this._syncMetadata();
  }

  /** Transport state. Call setPlaying(true) from inside the play gesture so the element may start. */
  setPlaying(playing) {
    this._playing = !!playing;
    if (this._playing) this._startElement();
    const ms = this._session();
    if (ms) ms.playbackState = this._playing ? "playing" : "paused";
  }

  /**
   * Turn background playback (the element route) on or off, live. Call from a
   * user gesture: turning it on while playing starts the <audio> element.
   */
  setBackground(on) {
    if (!!on === this.useElement) return;
    if (on) {
      this._enableElement();
      if (this._playing) this._startElement();
      return;
    }
    this.useElement = false;
    this._elementStarted = false;
    this._cancelGestureRetry?.();
    this._setRoute("direct");
    if (this._audio) {
      this._audio.pause();
      this._audio.srcObject = null;
    }
    this._audio = this._dest = null;
  }

  /**
   * Rebuild the output without reloading the page, for sound that has gone bad
   * (crackle, silence) and stays bad. On the element route, a new stream and
   * <audio> replace the old ones. `reopen` also suspends and resumes the
   * context, which makes the browser reopen the audio device (a short gap).
   * @returns {Promise<string>} the route in use afterwards
   */
  async resetOutput({ reopen = true } = {}) {
    if (this._resetting) return this._resetting;
    this._resetting = this._resetOutput(reopen).finally(() => (this._resetting = null));
    return this._resetting;
  }

  destroy() {
    this._destroyed = true;
    this._cancelGestureRetry?.();
    this._unwatchOutput?.();
    const ms = this._session();
    if (ms) {
      for (const a of ["play", "pause", "stop", "nexttrack", "previoustrack"]) {
        try {
          ms.setActionHandler(a, null);
        } catch {}
      }
      ms.metadata = null;
      ms.playbackState = "none";
    }
    try {
      this._input.disconnect();
    } catch {}
    if (this._audio) {
      this._audio.pause();
      this._audio.srcObject = null;
    }
  }

  // ---- internals ----

  _enableElement() {
    if (typeof this.ctx.createMediaStreamDestination !== "function" || typeof document === "undefined") return;
    this._dest = this.ctx.createMediaStreamDestination();
    this._audio = this._createElement(this._dest);
    this.useElement = true;
  }

  /** The element was blocked without a gesture: direct output sounds meanwhile, the next tap restores the element. */
  _retryOnGesture() {
    if (this._cancelGestureRetry) return;
    const retry = () => {
      this._cancelGestureRetry?.();
      if (this._playing) this._startElement();
    };
    document.addEventListener("pointerup", retry, true);
    this._cancelGestureRetry = () => {
      document.removeEventListener("pointerup", retry, true);
      this._cancelGestureRetry = null;
    };
  }

  _createElement(dest) {
    const el = document.createElement("audio");
    el.setAttribute("playsinline", "");
    el.setAttribute("aria-hidden", "true");
    el.srcObject = dest.stream;
    return el;
  }

  async _resetOutput(reopen) {
    if (this._elementStarted) {
      const oldAudio = this._audio;
      const dest = this.ctx.createMediaStreamDestination();
      const audio = this._createElement(dest);
      let ok = true;
      try {
        await audio.play();
      } catch (err) {
        ok = false; // no gesture: direct output still sounds; the next Play retries the element
        console.warn("[media-session] <audio> output did not restart; using direct output", err);
      }
      if (this._destroyed || !this.useElement) {
        audio.pause();
        audio.srcObject = null;
        return this._route;
      }
      this._dest = dest;
      this._audio = audio;
      this._elementStarted = ok;
      this._route = null; // same route name, new nodes: force the reconnect
      this._setRoute(ok ? "element" : "direct");
      if (!ok) this._retryOnGesture();
      oldAudio.pause();
      oldAudio.srcObject = null;
    }
    if (reopen && this.ctx.state === "running") {
      await this.ctx.suspend();
      await this.ctx.resume();
    }
    return this._route;
  }

  /**
   * Screen sleep, a phone call, Siri, or a headphone / Bluetooth change can
   * leave the element route distorted until reload, so rebuild it once the page
   * or the output is back.
   */
  _watchOutput() {
    let last = this.ctx.state;
    const rebuild = () => {
      if (this._elementStarted) this.resetOutput({ reopen: false });
    };
    const onState = () => {
      const was = last;
      last = this.ctx.state;
      if (was === "interrupted" && last === "running") rebuild();
    };
    let wasHidden = false;
    const onVisibility = () => {
      if (document.visibilityState === "hidden") {
        wasHidden = true;
        return;
      }
      if (!wasHidden) return;
      wasHidden = false;
      rebuild();
      // Without background playback the OS stops the context while locked; pick up again on wake.
      if (this._playing && this.ctx.state !== "running") Promise.resolve(this.ctx.resume?.()).catch(() => {});
    };
    if (typeof document !== "undefined") document.addEventListener("visibilitychange", onVisibility);
    const md = navigator.mediaDevices;
    this.ctx.addEventListener?.("statechange", onState);
    md?.addEventListener?.("devicechange", rebuild);
    this._unwatchOutput = () => {
      this.ctx.removeEventListener?.("statechange", onState);
      md?.removeEventListener?.("devicechange", rebuild);
      if (typeof document !== "undefined") document.removeEventListener("visibilitychange", onVisibility);
    };
  }

  _session() {
    return typeof navigator !== "undefined" && "mediaSession" in navigator ? navigator.mediaSession : null;
  }

  _setRoute(route) {
    if (route === this._route) return;
    try {
      this._input.disconnect();
    } catch {}
    this._input.connect(route === "element" ? this._dest : this.ctx.destination);
    this._route = route;
  }

  _startElement() {
    if (!this._audio || this._elementStarted) return;
    this._elementStarted = true;
    const audio = this._audio;
    Promise.resolve(audio.play()).then(
      () => this._audio === audio && this._setRoute("element"), // unless replaced or turned off meanwhile
      (err) => {
        if (this._audio !== audio) return;
        // Blocked (no gesture) or unsupported: stay direct, retry on the next Play.
        this._elementStarted = false;
        console.warn("[media-session] <audio> output did not start; using direct output", err);
      },
    );
  }

  _installHandlers() {
    const ms = this._session();
    if (!ms) return;
    const { onPlay, onStop, onNext, onPrev } = this._opts;
    const set = (action, fn) => {
      try {
        ms.setActionHandler(action, fn ? () => fn() : null);
      } catch {
        /* action not supported by this browser */
      }
    };
    set("play", onPlay);
    set("pause", onStop);
    set("stop", onStop);
    set("nexttrack", onNext);
    set("previoustrack", onPrev);
  }

  _syncMetadata() {
    const ms = this._session();
    if (!ms || typeof MediaMetadata === "undefined") return;
    ms.metadata = new MediaMetadata({
      title: this._title || "Untitled",
      artist: this._opts.artist ?? "WAM",
      artwork: this._opts.artwork ?? [],
    });
  }
}
