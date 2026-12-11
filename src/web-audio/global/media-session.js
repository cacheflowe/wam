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
   * @param {boolean} [opts.useElement]  route through an <audio> element (default: iOS only)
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
    this.useElement = override ? override === "element" : (opts.useElement ?? isIOS());
    if (this.useElement && typeof ctx.createMediaStreamDestination === "function" && typeof document !== "undefined") {
      this._dest = ctx.createMediaStreamDestination();
      const el = document.createElement("audio");
      el.setAttribute("playsinline", "");
      el.setAttribute("aria-hidden", "true");
      el.srcObject = this._dest.stream;
      this._audio = el;
    } else {
      this.useElement = false;
    }
    this._setRoute("direct");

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

  destroy() {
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
    const p = this._audio.play();
    Promise.resolve(p).then(
      () => this._setRoute("element"),
      (err) => {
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
