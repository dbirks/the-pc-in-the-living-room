# Background research and evidence

## Scope and evidence rules
This is a consolidated handoff of the available research, not a verbatim copy of the unavailable Deep Research attachments. Primary documentation should be rechecked against pinned software versions. Source discovery, actual media inspection, real emulator execution and hardware certification are different things. None of the commercial titles has been executed in this session.

## Runtime candidates and decision
Start with js-dos for DOS and file-mounted Windows 3.x; investigate DOSBox-X backend first for Windows and machine snapshots. Do not presume native DOSBox-X features exist in the WASM build. ScummVM is preferred for Humongous Entertainment games; its Emscripten build and save integration must be tested separately. v86 is a fallback for full Windows VMs, not a mandatory dependency. DOSBox Pure/EmulatorJS may be useful for console games or alternative PC runtime, but must pass persistence tests. Evaluate modern engine reimplementations (including ScummVM Director support) at exact edition level rather than claiming support for whole franchises.

| Engine | Evidence | Caveat |
|---|---|---|
| js-dos | [Player API](https://js-dos.com/player-api.html), [command interface](https://js-dos.com/command-interface.html), [bundle format](https://js-dos.com/jsdos-bundle.html), [persistence](https://js-dos.com/save-load-game-progress.html) | Filesystem save != RAM snapshot. Validate actual signatures and runtime version. |
| DOSBox-X | [Windows 3.x guide](https://dosbox-x.com/wiki/Guide%3AInstalling-Windows-3.x), [project](https://dosbox-x.com/) | Native guide is not proof of browser implementation. |
| js-dos Sockdrive | [Windows 9x](https://js-dos.com/win9x-sockdrive.html), [conversion](https://js-dos.com/publish-sockdrive-bundle.html) | Block storage addresses large-disk changes; local write/offline support and licensing need testing. Conversion may require native tooling. |
| v86 | [source](https://github.com/copy/v86), [API types](https://github.com/copy/v86/blob/master/v86.d.ts) | Machine state save/restore documented; matching disk/config/version and audio/performance need verification. |
| ScummVM | [compatibility](https://www.scummvm.org/compatibility/), [Emscripten build](https://github.com/scummvm/scummvm/tree/master/dists/emscripten), [game data](https://docs.scummvm.org/en/latest/use_scummvm/game_files.html), [official demos](https://www.scummvm.org/demos/) | IDBFS synchronization or other durable save integration needs proof. |
| DOSBox Pure | [Libretro docs](https://docs.libretro.com/library/dosbox_pure/) | Test native saves vs snapshots, especially [EmulatorJS issue #1265](https://github.com/EmulatorJS/EmulatorJS/issues/1265). |
| EmulatorJS | [docs](https://emulatorjs.org/docs/) | Defer until priority PC games work. |

## Acquisition evidence
- [Archive search APIs](https://doc-tools.readthedocs.io/en/ia-test-gsod/item-search-apis.html), [metadata](https://doc-tools.readthedocs.io/en/ia-test-gsod/md-read.html), [agent skills](https://github.com/internetarchive/internet-archive-skills).
- Search via advancedsearch.php; item metadata via /metadata/{identifier}; download via /download/{identifier}/{filename}; select explicit files, not entire item. Use metadata checksums if present; SHA-256 internal identity.
- [Reported CORS endpoint research](https://github.com/fuzheado/Internet-Archive-AI-Skills) indicated metadata/search access but binary downloads may be blocked; not independently verified here. Run actual browser requests against selected media and record headers, redirects and Range responses. Browser service workers cannot bypass CORS; opaque no-cors response bodies cannot be read or hashed. Use optional same-origin download relay only for public authorized files; no circumventing restricted items.
- [Cloudflare Workers limits](https://developers.cloudflare.com/workers/platform/limits/), [streams](https://developers.cloudflare.com/workers/runtime-apis/streams/). Validate current limits for static assets/WASM, CPU, memory, streamed responses and request quotas. Stream rather than buffer, disable inappropriate shared caching. Hosting the app does not require hosting the games.

## Original Microsoft evidence
Archived Microsoft articles are stronger than generic emulator tutorials, but verify links and exact editions before turning them into recipes.
- [Q140768](https://jeffpar.github.io/kbarchive/kb/140/Q140768/) — native game save behavior; Solar System no native save, Human Body graceful exit, Ocean explicit slots, Earth and Dinosaurs explicit saves.
- [Q123733](https://jeffpar.github.io/kbarchive/kb/123/Q123733/), [Q122113](https://jeffpar.github.io/kbarchive/kb/122/Q122113/), [Q139079](https://jeffpar.github.io/kbarchive/kb/139/Q139079/) — early system requirements; check exact article titles.
- [Q150248](https://jeffpar.github.io/kbarchive/kb/150/Q150248/), [Q153434](https://jeffpar.github.io/kbarchive/kb/153/Q153434/), [Q168359](https://jeffpar.github.io/kbarchive/kb/168/Q168359/) — Earth/Dinosaurs/Rainforest requirements leads.
- [Q147276](https://jeffpar.github.io/kbarchive/kb/147/Q147276/) — CD paths; [Q151465](https://jeffpar.github.io/kbarchive/kb/151/Q151465/) — Ocean version; [Q150476](https://jeffpar.github.io/kbarchive/kb/150/Q150476/) — Ocean repeated-launch issue; [Q150414](https://jeffpar.github.io/kbarchive/kb/150/Q150414/) — license save files.
- [Q269807](https://jeffpar.github.io/kbarchive/kb/269/Q269807/) — later activity-center CD ejection crash; stop/suspend guest before unmounting media.
- [Home Kids KB index](https://jeffpar.github.io/kbarchive/id/homekids/) — source for additional game-specific research.

## Browser primitives
[OPFS](https://developer.mozilla.org/en-US/docs/Web/API/File_System_API/Origin_private_file_system), [storage quota and eviction](https://developer.mozilla.org/en-US/docs/Web/API/Storage_API/Storage_quotas_and_eviction_criteria), [Web Locks](https://developer.mozilla.org/en-US/docs/Web/API/Web_Locks_API), [CORS](https://developer.mozilla.org/en-US/docs/Web/HTTP/Guides/CORS), [cross-origin isolation](https://developer.mozilla.org/en-US/docs/Web/API/Window/crossOriginIsolated). Keep stable HTTPS origin/profile. Installed Chromium PWA and tab share site data when same profile and origin; other profiles/browsers/devices do not. Persistence permission reduces eviction risk but does not protect against manual deletion.

## Development tooling
[Playwright CLI](https://playwright.dev/agent-cli/introduction), [Playwright Test](https://playwright.dev/docs/intro), [persistent context](https://playwright.dev/docs/api/class-browsertype#browser-type-launch-persistent-context), [js-dos MCP](https://js-dos.com/js-dos-mcp.html) (optional, verify availability/platform/API), [zip.js](https://gildas-lormeau.github.io/zip.js/api/), [hash-wasm](https://github.com/Daninet/hash-wasm), [Dexie](https://dexie.org/), [Vite PWA](https://vite-pwa-org.netlify.app/). Do not make speculative tools mandatory. Record installed versions and lockfile.
