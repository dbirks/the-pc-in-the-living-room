/**
 * scummvm-host.js — the glue of public/scummvm-host.html, the page
 * src/runtime/scummvm.ts loads in a same-origin iframe. The reasoning is in
 * docs/adr/0008-scummvm-integration.md; this file is only ever loaded by that
 * iframe, so it is plain ES2017 with no bundler and no imports: it must run
 * before the emulator does.
 *
 * URL: /scummvm-host.html?gameDir=games/<id>/bundle/game&target=<scummvm game id>
 *      [&engine=scumm&platform=dos&language=en&extraArgs=…&restore=1]
 *
 * Four hooks, in this order:
 *
 *  1. fetch mapping, installed before scummvm.js loads because the build captures
 *     the global `fetch` binding while it loads. The port has DATA_PATH="/data"
 *     compiled in, resolves it against the page URL and reaches every byte with
 *     `fetch()`, so: `/data/games/index.json` is answered with a listing of
 *     exactly one game whose `baseUrl` is `/opfs/<gameDir>` (the service worker
 *     route of src/sw.ts), anything else under `/data/games/<target>` is rewritten
 *     to that base, and any other `/data/**` request is served from the
 *     self-hosted runtime files in `/vendor/scummvm/`.
 *  2. Module.noInitialRun: we call ScummVM's `main` ourselves (the build exports
 *     it as `_main(argc, argv)`) after scummvm.ini and the save games to restore
 *     have been written into the engine's IDBFS home. Seeding through the built-in
 *     `fetch("scummvm.ini")` path would only ever happen once per browser profile
 *     and could not carry save games at all.
 *  3. Escape, capture phase, so the app overlay opens and the game never sees it.
 *  4. pause/resume: suspend the collected AudioContexts and ask the engine to
 *     pause its mixer through the exported `Engine::pauseEngineIntern`.
 *
 * Messages out: host-ready, progress, ready, error, exited, escape, saves,
 * saves-imported, info. Messages in: import-saves, pause, resume, export-saves,
 * focus, quit. Both directions check origin and source.
 *
 * Facts about the pinned build (docs/adr/0004-scummvm.md) this file relies on:
 *   DATA_PATH "/data", HOME "/home/web_user", IDBFS mounted there with
 *   autoPersist, saves below $HOME/saves, main exported as `__main_argc_argv`.
 */
/* global window, document, console, Response, Request, TextEncoder, URL, URLSearchParams, setTimeout, clearTimeout, setInterval, clearInterval, requestAnimationFrame */

(function () {
  'use strict';

  // The launch parameters are in the fragment (see the note in
  // src/runtime/scummvm.ts: a query string would take the request past the
  // service worker's precache entry). The build's own shell code also reads the
  // fragment into Module.arguments; we ignore that and pass our command line to
  // main ourselves, so the two cannot disagree.
  var query = new URLSearchParams((window.location.hash || '').replace(/^#/, ''));
  var gameDir = query.get('gameDir') || '';
  var target = query.get('target') || '';
  var engine = query.get('engine') || 'scumm';
  var platform = query.get('platform') || 'dos';
  var language = query.get('language') || 'en';
  var home = query.get('home') || '/home/web_user';
  var extraArgs = (query.get('extraArgs') || '').split(' ').filter(nonEmpty);

  function nonEmpty(value) {
    return value !== '';
  }

  /** The directory ScummVM plays from; --path and the ini's path= must agree. */
  var GAME_NODE = '/data/games/' + target;
  /** Where that directory really lives: our OPFS, through the service worker. */
  var OPFS_BASE = '/opfs/' + gameDir;
  var VENDOR = '/vendor/scummvm';

  /** ScummVM's save directory, and the prefix of this game's save files. */
  var SAVE_DIR = home + '/saves';
  var SAVE_PREFIX = target.toLowerCase();

  var state = {
    booted: false,
    launched: false,
    ready: false,
    exited: false,
    paused: false,
    /** null = nothing to restore · false = waiting for it · true = in place. */
    imported: query.get('restore') === '1' ? false : null,
    /** Did the parent's import-saves payload arrive at all? */
    received: query.get('restore') === '1' ? false : true,
    saveFiles: [],
    bootTimer: 0,
    frameTimer: 0,
    seeded: false,
    watching: false,
  };

  if (window.top === window.self) {
    document.title = 'Retro Learning · ScummVM host page (start games from the child screen)';
    return;
  }
  var canvas = document.getElementById('canvas');
  if (
    !check(/^games\/[A-Za-z0-9._-]+\/bundle\/game$/, gameDir, 'gameDir') ||
    !check(/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/, target, 'target') ||
    !check(/^[a-z0-9_]{1,16}$/, engine, 'engine') ||
    !canvas
  ) {
    return;
  }

  // --------------------------------------------------------------------------
  // messaging
  // --------------------------------------------------------------------------

  function post(message, transfer) {
    try {
      window.parent.postMessage(message, window.location.origin, transfer);
    } catch {
      /* the parent navigated away; this iframe is about to be removed */
    }
  }

  function log(message) {
    try {
      console.warn('[scummvm-host] ' + message);
    } catch {
      /* no console */
    }
  }

  function fail(message) {
    log(message);
    post({ type: 'error', message: message });
  }

  function check(pattern, value, name) {
    if (pattern.test(value)) return true;
    fail('refusing unsafe ' + name + ' parameter');
    return false;
  }

  window.__scummvmHostFail = fail;

  // --------------------------------------------------------------------------
  // 1. the /data mapping
  // --------------------------------------------------------------------------

  var nativeFetch = window.fetch.bind(window);

  function answer(text, type) {
    return Promise.resolve(
      new Response(text, {
        status: 200,
        headers: { 'content-type': type, 'content-length': String(text.length) },
      }),
    );
  }

  /** One game in the whole "data" tree, read straight out of OPFS. */
  function gamesIndex() {
    var listing = {};
    listing[target] = { baseUrl: OPFS_BASE };
    return JSON.stringify(listing);
  }

  function iniText() {
    return [
      '[scummvm]',
      'versioninfo=2026.4.1',
      'gui_theme=scummmodern',
      'fullscreen=false',
      'confirm_exit=false',
      'gui_return_to_launcher_at_exit=false',
      'gui_notifications_startup=false',
      'savepath=' + SAVE_DIR,
      '',
      '[' + target + ']',
      'path=' + GAME_NODE,
      'engineid=' + engine,
      'gameid=' + target,
      'platform=' + platform,
      'language=' + language,
      'guioptions=' + gameGuiOptions(),
      'savepath=' + SAVE_DIR,
      '',
    ].join('\n');
  }

  /**
   * Aspect ratio correction stays on (the "notr" flag is what switches it off,
   * and the 320x200 DOS releases of these games need it); MIDI off, because a
   * browser has no device for it and the setup dialog would only confuse a child.
   */
  function gameGuiOptions() {
    return 'sndNoMIDI lang_' + language.charAt(0).toUpperCase() + language.slice(1);
  }

  function mapped(input) {
    var raw = typeof input === 'string' ? input : input && input.url ? input.url : String(input);
    var url;
    try {
      url = new URL(raw, window.location.href);
    } catch {
      return null;
    }
    if (url.origin !== window.location.origin) return null;
    var path = url.pathname;
    if (path === '/data/games/index.json') return { response: answer(gamesIndex(), 'application/json') };
    if (path === '/scummvm.ini') return { response: answer(iniText(), 'text/plain; charset=utf-8') };
    if (path === GAME_NODE || path.indexOf(GAME_NODE + '/') === 0) {
      return { url: OPFS_BASE + path.slice(GAME_NODE.length) + url.search };
    }
    if (path.indexOf('/data/') === 0) return { url: VENDOR + path + url.search };
    return null;
  }

  window.fetch = function (input, init) {
    var redirect = mapped(input);
    if (!redirect) return nativeFetch(input, init);
    if (redirect.response) return redirect.response;
    // A Request carries its own method and headers (a Range header among them),
    // so copy the request rather than only passing its url.
    if (typeof Request === 'function' && input instanceof Request) {
      return nativeFetch(new Request(redirect.url, input));
    }
    return nativeFetch(redirect.url, init);
  };

  // --------------------------------------------------------------------------
  // 2. Module, and running main ourselves
  // --------------------------------------------------------------------------

  forcePreserveDrawingBuffer();

  window.Module = {
    canvas: canvas,
    noInitialRun: true,
    arguments: [],
    print: function (text) {
      onStdout(String(text));
    },
    printErr: function (text) {
      onStdout(String(text));
    },
    setStatus: function (text) {
      if (text) post({ type: 'progress', fraction: 0.15, label: String(text) });
    },
    onAbort: function (what) {
      fail('the game engine stopped: ' + what);
    },
    onExit: function (code) {
      if (state.exited) return;
      state.exited = true;
      post({ type: 'exited', code: code });
    },
    onRuntimeInitialized: function () {
      boot();
    },
  };

  // Docs/adr/0004: this console noise is known and harmless.
  var NOISE = /has already been declared|translations\.dat|gui-icons\/|virtual keyboard|Web MIDI|No voice is available|persist\(\)/i;

  function onStdout(line) {
    if (line === '' || NOISE.test(line)) return;
    // Mirror the engine's own console, so a browser console (and the e2e
    // trace) shows what ScummVM is doing.
    try {
      console.info('[scummvm] ' + line);
    } catch {
      /* no console */
    }
    if (/User picked target/.test(line)) {
      state.launched = true;
      post({ type: 'progress', fraction: 0.85 });
      watchForFirstFrame();
      return;
    }
    if (/error|warning|unable|failed|cannot|denied/i.test(line)) post({ type: 'info', text: line });
  }

  function fs() {
    return window.Module && window.Module['FS'] ? window.Module['FS'] : window.FS;
  }

  function syncfs(load) {
    var FS = fs();
    return new Promise(function (resolve, reject) {
      FS.syncfs(load, function (err) {
        if (err) reject(err);
        else resolve();
      });
    });
  }

  /**
   * Mount the engine's IDBFS home, write the parent's scummvm.ini and the save
   * games to restore, unmount. ScummVM then mounts the same directory itself
   * (with autoPersist), reads exactly this, and goes straight into the game.
   *
   * A restore is only ever applied here: `restore=1` in the url makes the host
   * wait for the import-saves message before it starts the engine at all, so a
   * "Keep going" game is never playable before its saves are in place.
   */
  function seedFilesystem() {
    var FS = fs();
    var IDBFS = window.IDBFS || (window.Module && window.Module['IDBFS']);
    if (!FS || !IDBFS) return Promise.resolve(false);
    var mounted = false;
    return Promise.resolve()
      .then(function () {
        FS.mkdirTree(home);
        FS.mount(IDBFS, {}, home);
        mounted = true;
        return syncfs(true);
      })
      .then(function () {
        FS.writeFile(home + '/scummvm.ini', iniText());
        try {
          FS.mkdir(home + '/extras');
        } catch {
          /* already there */
        }
        FS.mkdirTree(SAVE_DIR);
        writeSaveFiles(FS);
        return syncfs(false);
      })
      .then(function () {
        if (mounted) FS.unmount(home);
        return true;
      })
      .catch(function (err) {
        log('could not seed ' + home + ': ' + err);
        try {
          if (mounted) FS.unmount(home);
        } catch {
          /* never mounted */
        }
        return false;
      });
  }

  function writeSaveFiles(FS) {
    var files = state.saveFiles;
    var written = 0;
    for (var i = 0; i < files.length; i += 1) {
      var name = String(files[i].name).split('/').pop();
      if (!name || name === '.' || name === '..') continue;
      FS.writeFile(SAVE_DIR + '/' + name, new Uint8Array(files[i].bytes));
      written += 1;
    }
    state.imported = true;
    if (written > 0) post({ type: 'saves-imported', count: written, applied: true });
    return written;
  }

  function boot() {
    state.booted = true;
    state.bootTimer = setTimeout(function () {
      if (!state.ready && !state.exited) fail('the game did not start within 180 seconds');
    }, 180000);
    waitForRestore()
      .then(seedFilesystem)
      .then(function () {
        state.seeded = true;
        runScummVM();
      });
  }

  /**
   * With restore=1 the engine does not start until the save games are here.
   * The gate is `received` (the payload is in hand), not `imported`: the
   * payload is only *applied* by seedFilesystem, which is what runs after this.
   */
  function waitForRestore() {
    if (state.received) return Promise.resolve();
    return new Promise(function (resolve) {
      var waited = 0;
      var timer = setInterval(function () {
        waited += 100;
        if (state.received || waited > 10000) {
          clearInterval(timer);
          if (!state.received) {
            log('the parent sent no save games; starting without a restore');
            state.imported = true;
          }
          resolve();
        }
      }, 100);
    });
  }

  /**
   * toBlob()/drawImage on the game canvas need the drawing buffer to survive the
   * frame, which WebGL only does when the context was created with
   * preserveDrawingBuffer. ScummVM's SDL2 backend creates the context with its
   * own attributes, so both places where a context can be made are patched:
   * HTMLCanvasElement.prototype.getContext (before the engine's script runs, so
   * the Safari workaround inside GL.createContext captures *this* one) and
   * GL.createContext itself.
   */
  function forcePreserveDrawingBuffer() {
    var proto = window.HTMLCanvasElement && window.HTMLCanvasElement.prototype;
    if (proto && typeof proto.getContext === 'function' && !proto.__retroLearningContext) {
      var originalGetContext = proto.getContext;
      proto.getContext = function (type, attributes) {
        if (type === 'webgl2' || type === 'webgl' || type === 'experimental-webgl') {
          var withBuffer = {};
          var key;
          for (key in attributes) {
            if (Object.prototype.hasOwnProperty.call(attributes, key)) withBuffer[key] = attributes[key];
          }
          withBuffer.preserveDrawingBuffer = true;
          attributes = withBuffer;
        }
        return originalGetContext.call(this, type, attributes);
      };
      proto.__retroLearningContext = true;
    }
    var GL = window.GL || (window.Module && window.Module['GL']);
    if (GL && typeof GL.createContext === 'function' && !GL.__retroLearningSwap) {
      var original = GL.createContext;
      GL.createContext = function (element, attributes) {
        if (attributes) attributes.preserveDrawingBuffer = true;
        return original(element, attributes);
      };
      GL.__retroLearningSwap = true;
    }
  }

  /** No launcher: this game, this path, nothing else. */
  function mainArguments() {
    var args = ['scummvm', '--path=' + GAME_NODE, target];
    return args.concat(extraArgs);
  }

  function runScummVM() {
    var Module = window.Module;
    post({ type: 'progress', fraction: 0.6 });
    var main = Module['_main'];
    if (typeof main !== 'function') {
      fail('this ScummVM build does not export main');
      return;
    }
    var args = mainArguments();
    var encoder = new TextEncoder();
    // Every _malloc may grow the wasm memory, which throws away the typed-array
    // views we hold, so the heap is looked up again for each write.
    var pointers = [];
    var argv;
    try {
      for (var i = 0; i < args.length; i += 1) {
        var bytes = encoder.encode(args[i]);
        var ptr = Module._malloc(bytes.length + 1);
        Module['HEAPU8'].set(bytes, ptr);
        Module['HEAPU8'][ptr + bytes.length] = 0;
        pointers.push(ptr);
      }
      argv = Module._malloc(4 * (args.length + 1));
      var heap32 = Module['HEAP32'];
      for (var slot = 0; slot < args.length; slot += 1) {
        heap32[(argv >> 2) + slot] = pointers[slot];
      }
      heap32[(argv >> 2) + args.length] = 0;
      main(args.length, argv);
    } catch (err) {
      if (err && (err.name === 'ExitStatus' || /exit/i.test(String(err && err.name)))) {
        state.exited = true;
        post({ type: 'exited', code: err.status || 0 });
        return;
      }
      fail('the game could not be started: ' + err);
    }
    // The strings and argv stay allocated on purpose: with Asyncify, main()
    // returns as soon as the engine's first asynchronous step unwinds, and
    // ScummVM is still reading its command line. Freeing them there hands the
    // engine a half-overwritten argument vector ("Stray argument '(null)'",
    // measured). They belong to the process, which ends with this iframe.
  }

  // --------------------------------------------------------------------------
  // 3. the first painted frame, which is what "ready" means
  // --------------------------------------------------------------------------

  /** 32x24 sample of the game canvas; null when nothing has been drawn yet. */
  function sampleFrame() {
    if (canvas.width < 8 || canvas.height < 8) return null;
    if (!sampleFrame.target) {
      sampleFrame.target = document.createElement('canvas');
      sampleFrame.target.width = 32;
      sampleFrame.target.height = 24;
      sampleFrame.context = sampleFrame.target.getContext('2d', { willReadFrequently: true });
    }
    var context = sampleFrame.context;
    if (!context) return null;
    try {
      context.drawImage(canvas, 0, 0, 32, 24);
      return context.getImageData(0, 0, 32, 24).data;
    } catch {
      return null;
    }
  }

  function isBlank(pixels) {
    if (pixels === null) return true;
    for (var i = 0; i < pixels.length; i += 4) {
      if (pixels[i] !== 0 || pixels[i + 1] !== 0 || pixels[i + 2] !== 0) return false;
    }
    return true;
  }

  function watchForFirstFrame() {
    if (state.ready || state.watching) return;
    state.watching = true;
    var seen = 0;
    var timer = setInterval(function () {
      if (state.ready) {
        clearInterval(timer);
        return;
      }
      if (!isBlank(sampleFrame())) seen += 1;
      else seen = 0;
      // Two samples in a row: a real picture, not a half-painted frame.
      if (seen < 2) return;
      if (state.imported === false) return; // the restore has not been written yet
      clearInterval(timer);
      markReady();
    }, 120);
    state.frameTimer = timer;
    // The same check, for a game that never prints "User picked target".
    setTimeout(function () {
      if (!state.ready) watchForFirstFrameHard();
    }, 4000);
  }

  function watchForFirstFrameHard() {
    if (state.ready) return;
    var timer = setInterval(function () {
      if (state.ready) {
        clearInterval(timer);
        return;
      }
      if (!isBlank(sampleFrame())) {
        clearInterval(timer);
        markReady();
      }
    }, 500);
  }

  function markReady() {
    if (state.ready) return;
    clearTimeout(state.bootTimer);
    clearInterval(state.frameTimer);
    state.ready = true;
    // Never let a missing restore hang the child.
    state.imported = true;
    requestAnimationFrame(function () {
      post({ type: 'ready' });
    });
  }

  // --------------------------------------------------------------------------
  // 4. pause, resume, saves, quit
  // --------------------------------------------------------------------------

  /**
   * ScummVM's own pause. Entering wasm while Asyncify has unwound the main loop
   * would be fatal, so this only runs from an ordinary JS turn with a clean
   * Asyncify state; audioPause() below is what guarantees the silence.
   */
  function enginePause(on) {
    var Module = window.Module;
    if (!Module) return false;
    var call = Module['_ZN6Engine17pauseEngineInternEb'];
    var engineGlobal = Module['_g_engine'];
    var heap = Module['HEAPU32'];
    if (typeof call !== 'function' || !engineGlobal || !heap) return false;
    var Asyncify = window.Asyncify;
    if (Asyncify && (Asyncify.currData || Asyncify.state !== 0)) return false;
    var self = heap[engineGlobal >> 2];
    if (!self) return false;
    try {
      call(self, on ? 1 : 0);
      return true;
    } catch (err) {
      log('engine pause rejected: ' + err);
      return false;
    }
  }

  // Collected, not replaced: suspending the contexts is what mutes the game
  // regardless of what the engine thinks about being paused.
  var contexts = [];
  ['AudioContext', 'webkitAudioContext'].forEach(function (name) {
    var Base = window[name];
    if (typeof Base !== 'function') return;
    var Wrapped = function () {
      var created = new Base(...arguments);
      contexts.push(created);
      return created;
    };
    Wrapped.prototype = Base.prototype;
    try {
      window[name] = Wrapped;
    } catch {
      /* frozen window: pause() then only pauses the mixer */
    }
  });

  function audioPause(on) {
    for (var i = 0; i < contexts.length; i += 1) {
      var context = contexts[i];
      try {
        if (on && context.state === 'running') void context.suspend();
        if (!on && context.state === 'suspended') void context.resume();
      } catch {
        /* ignore */
      }
    }
  }

  /**
   * The game's own save files, with their bytes.
   *
   * Naming, measured on the retail Putt-Putt Goes to the Moon: a save is
   * `<target>-<target>.sg<slot>` (plus `timestamps`, which belongs to the save
   * manager, and a `puttmoon-temp.sgs` while the panel is open). Everything that
   * starts with the target is this game's, everything else stays put.
   */
  function exportSaves() {
    var FS = fs();
    var files = [];
    var buffers = [];
    try {
      var names = FS.readdir(SAVE_DIR) || [];
      for (var i = 0; i < names.length; i += 1) {
        var name = names[i];
        if (name === '.' || name === '..') continue;
        if (name.toLowerCase().indexOf(SAVE_PREFIX) !== 0) continue;
        var stat;
        try {
          stat = FS.stat(SAVE_DIR + '/' + name);
        } catch {
          continue;
        }
        if (!FS.isFile(stat.mode)) continue;
        var bytes = FS.readFile(SAVE_DIR + '/' + name);
        var buffer = bytes.buffer;
        buffers.push(buffer);
        files.push({ name: name, bytes: buffer, size: bytes.length });
      }
    } catch (err) {
      log('no saves yet: ' + err);
    }
    post({ type: 'saves', files: files }, buffers);
  }

  function focusCanvas() {
    try {
      canvas.focus({ preventScroll: true });
    } catch {
      /* focus is optional; the child's first real click also gives it */
    }
  }

  function quit() {
    var Module = window.Module;
    try {
      // The same thing the pristine shell does on beforeunload: SIGINT, which
      // makes ScummVM leave the engine and flush the filesystem.
      if (Module && typeof Module['_raise'] === 'function') Module['_raise'](2);
    } catch (err) {
      log('raise(SIGINT) failed: ' + err);
    }
    setTimeout(function () {
      if (!state.exited) post({ type: 'exited', code: 0 });
    }, 200);
  }

  window.addEventListener('message', function (event) {
    if (event.origin !== window.location.origin || event.source !== window.parent) return;
    var data = event.data;
    if (!data || typeof data !== 'object') return;
    if (data.type === 'import-saves') {
      // Acknowledged on receipt, so the parent stops offering; a duplicate after
      // the engine is running would otherwise look like a failed restore.
      if (state.received) return;
      if (state.seeded) {
        // The engine is already running: the game has read its save directory,
        // so a restore now would be a lie. Say so instead of pretending.
        log('import-saves arrived after the game started; ignoring it');
        state.received = true;
        fail('the saved game could not be restored');
        return;
      }
      state.saveFiles = Array.isArray(data.files) ? data.files : [];
      state.imported = state.saveFiles.length > 0 ? false : true;
      state.received = true;
      post({ type: 'saves-imported', count: state.saveFiles.length, applied: false });
    } else if (data.type === 'pause') {
      state.paused = true;
      enginePause(true);
      audioPause(true);
      post({ type: 'paused' });
    } else if (data.type === 'resume') {
      state.paused = false;
      audioPause(false);
      enginePause(false);
      focusCanvas();
      post({ type: 'resumed' });
    } else if (data.type === 'export-saves') {
      exportSaves();
    } else if (data.type === 'focus') {
      focusCanvas();
    } else if (data.type === 'quit') {
      quit();
    }
  });


  // Escape belongs to the app, not to the game (src/child/PlayScreen.tsx).
  document.addEventListener(
    'keydown',
    function (event) {
      if (event.key !== 'Escape') return;
      event.stopPropagation();
      event.preventDefault();
      post({ type: 'escape' });
    },
    true,
  );

  // A blocking alert() inside the engine would freeze this frame's event loop.
  window.alert = function (text) {
    fail('the game said: ' + text);
  };

  window.addEventListener('error', function (event) {
    if (state.ready || state.exited) {
      post({ type: 'info', text: 'page error: ' + event.message });
      return;
    }
    fail('the game could not start: ' + event.message);
  });

  var loader = document.querySelector('script[src$="/scummvm.js"]');
  if (loader) {
    loader.addEventListener('error', function () {
      fail('the ScummVM runtime is not installed under ' + VENDOR + '/');
    });
  }

  // The parent answers this with the save games to restore (if any). The build's
  // own shell code also reads the fragment into Module.arguments; we ignore that
  // and hand main() our own argv, so the two cannot disagree.
  post({ type: 'host-ready' });
})();
