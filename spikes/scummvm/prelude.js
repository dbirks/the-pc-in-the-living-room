  <script>
  // ================= spike instrumentation (see spikes/scummvm/README.md) ===
  // The ScummVM shell routes Module.print/printErr to console.log/console.error,
  // so hooking the console captures ScummVM's stdout.
  //
  // Audio is measured *inside* the Web Audio graph, because the test browser is
  // launched with --mute-audio (and CI machines have no output device):
  //   * BaseAudioContext.prototype.createScriptProcessor is wrapped to sample the
  //     outputBuffer the engine fills — that is the SDL2 WebAudio backend of
  //     Emscripten writing ScummVM's mixed samples.
  //   * AudioNode.prototype.connect is wrapped so that whatever is connected to
  //     ctx.destination is also tapped by an AnalyserNode (catches AudioWorklet).
  window.__spike = { out: [], errors: [], audio: [], booted: false };

  (function instrumentConsole() {
    for (const [kind, fn] of [['out', 'log'], ['out', 'info'], ['err', 'error'], ['err', 'warn']]) {
      const orig = console[fn].bind(console);
      console[fn] = function (...args) {
        const text = args.map((a) => (typeof a === 'string' ? a : String(a))).join(' ');
        window.__spike.out.push(text);
        if (window.__spike.out.length > 6000) window.__spike.out.shift();
        if (kind === 'err') window.__spike.errors.push(text);
        if (/User picked target|ScummVM 20\d\d|Running engine/i.test(text)) window.__spike.booted = true;
        return orig(...args);
      };
    }
  })();

  function accumulate(rec, ch) {
    try {
      let sum = 0, peak = 0;
      const n = Math.max(1, Math.floor(ch.length / 3));
      for (let i = 0, k = 0; k < n; i += 3, k++) {
        const v = ch[i];
        sum += v * v;
        if (Math.abs(v) > peak) peak = Math.abs(v);
      }
      const rms = Math.sqrt(sum / n);
      rec.frames++;
      if (rms > rec.rms) rec.rms = rms;
      if (peak > rec.peak) rec.peak = peak;
      if (!rec.firstSoundMs && peak > 1e-3) rec.firstSoundMs = Math.round(performance.now() - rec.createdAt);
    } catch { /* instrumentation must never break the game */ }
  }

  (function instrumentAudio() {
    const contexts = new Map();

    function recFor(ctx) {
      let rec = contexts.get(ctx);
      if (!rec) {
        rec = {
          name: ctx.constructor.name, state: ctx.state, createdAt: performance.now(),
          frames: 0, rms: 0, peak: 0, firstSoundMs: 0, taps: 0, analyser: null, buf: null,
          createCalls: 0, sinkNodes: [], ctx,
        };
        contexts.set(ctx, rec);
        window.__spike.audio.push(rec);
        try { ctx.addEventListener('statechange', () => { rec.state = ctx.state; }); } catch { /* ignore */ }
      }
      return rec;
    }
    window.__spike.recFor = recFor;

    // 1. count script processor creations (SDL2/SDL3 WebAudio output path).
    //    NOTE: we deliberately do NOT wrap node.onaudioprocess here: replacing
    //    the accessor stops the browser from calling SDL's handler and silences
    //    the mixer.  Samples are measured at the master output tap below.
    for (const name of ['AudioContext', 'OfflineAudioContext', 'webkitAudioContext']) {
      const proto = window[name] && window[name].prototype;
      if (!proto || typeof proto.createScriptProcessor !== 'function' || proto.__spikePatched) continue;
      proto.__spikePatched = true;
      const orig = proto.createScriptProcessor;
      proto.createScriptProcessor = function (...a) {
        const node = orig.apply(this, a);
        recFor(this).createCalls++;
        return node;
      };
    }

    // 2. master output tap: AnalyserNodes only process what flows to a sink, so
    //    the tap is parked behind a muted gain node (WebAudio processes a branch
    //    because it reaches the destination, not because it is audible).
    const origConnect = AudioNode.prototype.connect;
    AudioNode.prototype.connect = function (target, ...rest) {
      try {
        const ctx = this.context;
        if (ctx && target === ctx.destination) {
          const rec = recFor(ctx);
          if (!rec.analyser) {
            rec.analyser = ctx.createAnalyser();
            rec.analyser.fftSize = 2048;
            rec.buf = new Float32Array(rec.analyser.fftSize);
            const sink = ctx.createGain();
            sink.gain.value = 0;
            rec.analyser.connect(sink);
            origConnect.call(sink, ctx.destination);
          }
          origConnect.call(this, rec.analyser);
          rec.taps++;
        }
      } catch { /* ignore */ }
      return origConnect.call(this, target, ...rest);
    };

    // 3. enumerate contexts (so the test can see their state)
    for (const name of ['AudioContext', 'OfflineAudioContext']) {
      const Base = window[name];
      if (!Base || Base.__spikeCtor) continue;
      const Patched = class extends Base {
        constructor(...a) { super(...a); recFor(this); }
      };
      Patched.__spikeCtor = true;
      window[name] = Patched;
    }
  })();

  // Sample the master output tap: {peak, rms} of the last 2048 frames.
  window.__spike.outputLevel = function () {
    let peak = 0, sum = 0, n = 0;
    for (const rec of window.__spike.audio) {
      if (!rec.analyser) continue;
      rec.analyser.getFloatTimeDomainData(rec.buf);
      for (let i = 0; i < rec.buf.length; i++) {
        const v = rec.buf[i];
        if (Math.abs(v) > peak) peak = Math.abs(v);
        sum += v * v;
        n++;
      }
    }
    return { peak: +peak.toFixed(5), rms: +Math.sqrt(sum / Math.max(1, n)).toFixed(6) };
  };
  window.__spike.outputPeak = () => window.__spike.outputLevel().peak;

  // Log input events the page actually receives (to tell "browser ate the key"
  // apart from "ScummVM ignored it").
  window.__spike.input = [];
  for (const type of ['keydown', 'mousedown', 'pointerdown', 'wheel']) {
    document.addEventListener(type, (e) => {
      const s = `${type} ${e.key || e.button} mods=${[e.ctrlKey && 'ctrl', e.altKey && 'alt', e.shiftKey && 'shift', e.metaKey && 'meta'].filter(Boolean).join('+')}`;
      window.__spike.input.push(s);
      if (window.__spike.input.length > 500) window.__spike.input.shift();
    }, true);
  }

  // ================= auto-launch: default ScummVM command line ===============
  // dists/emscripten/custom_shell-pre.js turns the URL fragment into
  // Module.arguments, so setting the fragment before the engine script runs is
  // how a static-file deployment is given a command line.  The default target
  // is the Putt-Putt Goes to the Moon demo registered in scummvm.ini.
  if (!location.hash) {
    location.replace(location.pathname + '#--path=/data/games/puttmoon-dos-demo-us puttmoon-dos-demo-us');
  }
  </script>

  <script async type="text/javascript" src="scummvm.js"></script>
