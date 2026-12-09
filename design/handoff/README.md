# Grown-up area redesign: design handoff for the coding agent

Last updated: 2026-12-08 (round 2). Owner: David. A copy lives in the claude.ai "dev" project as `claude/retro-learning-design-handoff.md`; keep the two in sync.

This folder is the brief for redesigning every parent-area screen (`src/admin/`), plus the fixes David asked for while reviewing the live app (https://retro-learning.pig.workers.dev/admin). It records what David said, what was decided, what each screen should look like and do, and what to watch for while building and testing. Where it differs from `docs/design.md` ("Parent side (plain and efficient…)"), this file wins: update `docs/design.md` to match as part of the work.

## What's in this folder

| Path | What it is |
|---|---|
| `README.md` | This handoff. |
| `screens/01-11*.png` | **The target design**, one picture per screen (look "A · Toy box"). Rendered from the canvas in a sandbox that could not load Google Fonts, so the type is a fallback sans: the real face is **Nunito** (see Visual system). Cover pictures are placeholder drawings: the app shows each game's own Archive.org tile. |
| `screens/x-rejected-*.png` | Looks B and C from round 1, kept for the record. Do not build them. |
| `before/*.png` | The current screens (dev build, 1366×900, with seeded games), for comparison. |
| `canvas/*.dc.html`, `canvas/canvas.json` | Source of the design canvas (an HTML-like design format). Reference only: read it for exact colours, sizes and copy; do not import it. |
| `patches/install-lock-other-tab.patch` | Ready fix for the jumping progress bar (note 10). `git apply` it, then run `pnpm test`. |

Design canvas (live, David's): https://claude.ai/artifact/TmULHryPGR7Vzr6dQwMS96

## David's notes (2026-12-08, voice notes, near-verbatim intent)

1. **Recommended list:** remove **Counter Test** (`dos-counter`) and **Putt-Putt Moon (demo)** (`putt-putt-moon-demo`).
2. **Redesign every admin screen.** "Give it your best shot." Style options first, then go all in.
3. **Search Archive.org:** show the **picture** and **more details** (publisher, year published, platform, size, description), not just the name.
4. **Paste an Archive.org URL** to open a game directly.
5. **Downloading / installing:** "reimagine that whole interface".
6. **Storage › "Keep games safe on this computer":** needs an info bubble explaining what it means.
7. **"Read screens aloud to my child"** was "not working at all". Round 2: **remove the feature** ("that's going to sound horrible using the built-in voice").
8. **"Show to kids" vs Visible / Hidden** reads as the opposite of what it does.
9. **Installed games go on the kids' shelf by default**, with no extra click.
10. **The progress bar jumps around** after coming back from another page or tab during a download.
11. **Magic School Bus: Solar System** plays too small.
12. Round 2: **first-run setup needs more information** (that everything is stored locally, and so on).
13. Round 2: **buttons with a solid shadow under them only** (no right edge) look odd. Make them flat.

## Decisions log

- **R0:** everything above is in scope. Shelf on by default **overrides** the old "a parent approves each game" rule (`docs/design.md`; the "Row 28" comment in `src/admin/InstallProgress.tsx`).
- **R1:** look **A · Toy box** for the whole parent area. The curated tab stays **Recommended**. Solar System: the classroom window is what's small (it sits inside a starry border), so add a per-game **Zoom in on the game** option. The living-room PC is **Linux or Raspberry Pi**. Search and Install layouts approved as drawn.
- **R2:** remaining screens approved ("Nice. Nice little info bubble."). **Read-aloud removed** from the whole app. Setup gets the "how it works" panel. **Flat buttons** (no `0 3px 0` shadow on any button; cards keep their soft shadow). Library switch label stays fixed: "On the kids' shelf" whether on or off.

## Visual system (look A · Toy box)

Same family as the child side (`src/styles/tokens.css`), calmer and denser.

| Token | Value | Use |
|---|---|---|
| bg | `#FFF7E8` | page |
| card | `#FFFFFF` | cards, inputs |
| ink | `#1F2937` | text |
| muted | `#6B5E4A` | secondary text (≈6:1 on bg) |
| line | `#E2D6BE` | 2px borders: secondary buttons, inputs |
| shadow | `#EADFC8` | card shadow `0 5px 0` (big cards `0 6px 0`, nav pill `0 3px 0`). **Cards only, never buttons.** |
| sand | `#F7F2E8` | quiet fills (shelf switch off, notes) |
| track | `#F1E7D3` | progress track, row dividers |
| blue / dark | `#2B6CB0` / `#1E4E80` | primary buttons (flat), links, switch on / hover and link hover |
| blue-soft | `#EAF3FC` | shelf switch on, "installs automatically", notices |
| green ink / soft | `#22663F` / `#E3F4E9` | "Tested" badges |
| amber ink / soft | `#6B4A00` / `#FFF1D6` | warnings |
| red / line / soft | `#B83248` / `#F3C4CC` / `#FDECEF` | Cancel, Remove, Delete, problems |
| sun | `#F6C343` | brand star |

- **Type:** Nunito 600–900, **self-hosted** (the app must work offline; `@fontsource-variable/nunito` works; add `woff2` to `injectManifest.globPatterns` in `vite.config.ts`; CSP already allows `font-src 'self'`). The child side's `--font` names Nunito but nothing loads it today, so both sides fall back to `system-ui`: self-hosting fixes both. Sizes: page title 40/900, card titles 19–21/900, body 15–17/700, small 13–14/700. **Tabular numbers** for sizes, percentages and times.
- **Shapes:** cards 24px radius (big 28–32px), pills 999px, inputs 16px radius and 48–52px tall, buttons ≥44px (primary 48–52px).
- **Layout:** 240px side menu (brand star + "Retro Learning / Grown-ups", six links with small stroke icons, the active one a white pill with the `0 3px 0` shadow, then the install tray, Lock, "← Back to kids' games"). Content up to ~1120px. Narrow screens: menu stacks above content, links wrap.
- **Icons:** original 24px stroke icons, `currentColor` (shapes in `canvas/Main.dc.html`). No emoji; ▶ on Test play is fine.

## Screens

Pictures in `screens/`. Behaviour notes per screen:

**Side menu (all pages).** Links: Library · Add games · Saves & backups · Storage · Diagnostics · Settings. **Install tray** under the links: one card per unfinished install (state ≠ done): "Installing", title, thin bar, "Downloading · 41%" (Checking files / Setting up / Paused / Needs a look), linking to the install page; hidden on that game's own install page. Then Lock and "← Back to kids' games".

**01 Library.** Header "Library" + "4 games · 2 on the kids' shelf" + primary "+ Add games". Grid of cover cards (`auto-fill, minmax(240px, 1fr)`): 4:3 cover (letter tile if none), title, "Windows 3.1 · 1994 · 150 MB" (platform and year from the recipe). Ready: the **shelf switch** (full width, fixed label "On the kids' shelf", sand when off, blue-soft when on), "▶ Test play", ⋯. The ⋯ menu holds **Zoom in on the game** (only where the recipe has a zoom rectangle, note 11) and **Remove from this computer** (red, existing confirm). Installing: bar + "Installing · 41%" linking to the install page. Broken: "Needs attention · See what happened". Empty: one card, "No games yet." + "Add games".

**02 Add games › Archive.org** (approved). Tabs are pills (Recommended · Archive.org · From this computer; selected = ink pill). One input, label "Search Archive.org, or paste a link to a game", primary Search, hint about links. **Link paste:** accept `archive.org/details/<id>` (also `/download/<id>/…`, `/embed/<id>`, with or without scheme and `www.`) and open that item's detail directly. **Results** (left): card-buttons with a 112px cover, title, "year · creator/publisher · platform", a badge (**Tested here** when a curated recipe uses the item, **Installs automatically** when `emulator` is dosbox, else **Can't install yet**) and a size chip; selected = 3px blue ring. **Detail** (right): big cover, title, "Publisher · year · platform", about three lines of description + More, facts (Publisher, Year, Runs on, Download "191 MB · 3 files", Archive item ↗), a status line, **Install · 191 MB** + "Show files" (file table behind it), "It goes on the kids' shelf as soon as it's installed."

**03 Installing / done** (approved). While installing: one card with a 180px cover, title, blue state ("Downloading…"), a **22px bar**, "41% · 79 of 191 MB" and "about 2 min left", a four-segment step track (1 Download · 2 Check files · 3 Set up · 4 On the shelf), Pause, Cancel (red outline), "Details: 3 files ▸" (per-file rows behind it), and the note "You can leave this page or close the window. It keeps going, shows in the side menu, and picks up where it stopped next time." Done: big cover, **Ready!**, "… is on the kids' shelf.", primary **▶ Test play**, "Back to library", and "Not for the kids yet? *Take it off the shelf*". Errors keep the red notice + Try again inside the card.

**04 Recommended.** Cards (`minmax(300px, 1fr)`): big cover, title, "Publisher · year · platform", green "✓ Tested: …" badge, the recipe's summary, **Install · 191 MB** or "✓ Installed · Open in Library". Test-only recipes are not listed (note 1).

**05 From this computer.** One card: dashed drop zone + Choose file…, "Name on the kids' shelf", "Program to start (DOS)" (monospace) with hint, sand note "Games added by hand haven't been tested here. If one doesn't start, Diagnostics shows why.", Install.

**06 Saves & backups.** Card "Back up every save to a file": **Download backup** + **Restore from a file…**. One card per game: 112px cover, title, red-outline "Delete saves", rows "Today, 4:12 PM · current", kind in words ("Where they left off" = snapshot, "The game's own saves" = native), size, **Go back to this** (dimmed on current). No saves: "This game has no saves of its own. Nothing to back up."

**07 Storage.** Usage card with a stacked bar (one colour per game) and legend. Card **"Keep games safe on this computer"** with an ⓘ bubble:
> Browsers clean out website data on their own when the disk runs low. Games are big, so they'd be first to go.
> Turning this on asks the browser to never do that here. The games and saves then stay until you remove them yourself. It doesn't use any extra space.

Under it an amber "Not protected yet…" line with **Protect the games** (`navigator.storage.persist()`); granted → blue-soft "Protected. The browser won't clear the games on its own." and no button; refused → say so, and that Chromium usually grants it once the app is installed or used often. Card "Each game": 72px cover, title, size on disk, note.

**08 Diagnostics.** **Copy report** in the header. "Can this computer run the games?" checklist in plain words (engines can start; files can be stored; protected from clean-up, linking to Storage), then app version and browser. **Test games** card (note 1): Counter Test (DOSBox check) and Putt-Putt Moon demo (ScummVM check), Install / ▶ Test play. "What happened lately": All / Problems only, rows with a level pill (Info / Heads-up / Problem), time, message, game, Details.

**09 Settings.** Password (three fields in a row + Change password) and Lock ("It also locks by itself after 15 minutes without a click." + Lock now). **No voice card** (removed).

**10 Lock screen.** Cream page, the child side's round Home button top-left (unchanged), one white card: padlock, "Grown-ups only", password, full-width flat **Unlock**, then "Back to games". Keep the wrong-password shake.

**11 First-run setup.** Step 1 "Welcome! Let's set up your game library." with four points (Everything stays on this computer · Games download from Archive.org · They play without internet · Kids only see their shelf) and Start. Step 2 "Create a grown-up password": "It keeps kids out of the grown-up area. It isn't an account: it never leaves this computer, and only a scrambled copy is saved, in this browser." Password, Once more, "At least 4 characters.", the sand note **"Forgot it later? There's no reset email. Clearing this site's data in the browser starts over, but that also removes the games and saves, so pick something you'll remember."**, and **Set password and add games**. Every sentence here must stay true to the code: the hash is PBKDF2 in `settings['auth']` (`src/lib/auth.ts`); no recovery path exists.

## Notes on each fix (what the code says)

| # | Where | What to build |
|---|---|---|
| 1 | `src/catalog/recipes.ts` | Keep both fixtures; add `testOnly: true` to the `Recipe` type and these two. Add games hides them. Diagnostics › Test games lists them **with the same test ids** (`add-recommended-<id>`, `add-recommended-install-<id>`). Point the e2e installs at `/admin/diagnostics`: `e2e/play-dos.spec.ts` (≈277, 395–405), `e2e/play-scummvm.spec.ts` (≈202, 232–235), `e2e/pwa.spec.ts` (≈271–275), `e2e/child-resilience.spec.ts` (≈292–304), and `setUpParentPassword` in `e2e/helpers.ts` if it assumes Add games. Test-only installs stay **off** the shelf. |
| 6 | `src/admin/Storage.tsx` | Bubble and wording above. The ⓘ is a real `<button aria-expanded>`; Escape and outside click close it. |
| 7 | `src/ui/speech.ts` and its users | **Remove read-aloud.** Users: `src/child/DoneOverlay.tsx`, `GetReady.tsx`, `PlayScreen.tsx`, `ResumeHint.tsx`, `Shelf.tsx`, `Trouble.tsx`, `src/ui/Gallery.tsx`, `src/ui/index.ts`, `src/admin/Settings.tsx`. Tests: `tests/unit/child.test.tsx`, `launchsteps-cover.test.tsx`, `settings.test.tsx`, `ui.test.tsx`. Keep the tap sounds (`src/ui/sounds.ts`). Update `docs/design.md` principle 8, the shelf/idle-nudge lines that say "spoken", and the acceptance-walk line about eyes shut. Leave a stored `settings['speech']` row alone (harmless). Why it "didn't work": it only used `localService` voices, and Chromium on Linux usually has none. |
| 8 | `src/admin/Library.tsx` | One `<button role="switch" aria-checked>` with the fixed label "On the kids' shelf". Keep `library-approve-<id>` and `install-approved` as ids: `e2e/helpers.ts switchOn()` uses `isChecked()`, which works on `role=switch`. |
| 9 | `src/lib/installer.ts` `startInstall` (`approved: false`) | `approved: recipe.testOnly !== true`. Done card as above. Update `tests/unit/installer.test.ts` (expects `approved: false`) and `tests/unit/add.test.tsx` ≈386–395 (expects "Show to kids"). Remove the Row 28 comment. |
| 10 | `src/lib/installer.ts` `withInstallLock` | **Confirmed bug, patch ready.** `navigator.locks.request(name, { ifAvailable: true }, cb)` ignored the lock argument. Per the Web Locks spec the callback still runs **with `null`** when another tab holds the lock, so a second tab (or the installed app window beside a browser tab) ran **a second download of the same files**; both wrote `bytesDone` to one row and the bar jumped between them. The unit test's fake lock manager skipped the callback instead of passing `null`, so the existing test "does nothing when another tab holds the install lock" never caught it. With the spec-correct fake it fails on the old code and passes with the fix (verified 2026-12-08). Apply `patches/install-lock-other-tab.patch`. Also keep the progress numbers in fixed-width tabular slots so the line never reflows. |
| 11 | `docs/screenshots/msb-solar-system/r-19-board-105.png` | The classroom is roughly 540×410 inside a starry 640×480 frame (~70% of the width). Add an optional recipe field `zoomTo: { x, y, width, height, screenWidth, screenHeight }` (guest pixels, measured from a real frame) and a per-game `zoom?: boolean` on `GameRecord`, toggled from Library ⋯. The play screen scales and crops the js-dos picture to that rectangle. **Clicks must still land in the right place**: js-dos maps the pointer from the canvas's own rectangle, so check whether a transform on an ancestor needs the mapping adjusted, and prove it with a click on a known hotspot (the QUIT sign, a planet poster). Write an ADR. |
| 12 | `src/admin/Setup.tsx` | Copy and layout above. Keep `setup-start`, `setup-password`, `setup-password2`, `setup-submit`, `setup-error`. |
| 13 | `src/admin/admin.css` | No `box-shadow` on any button. |

## Things to watch while building

- **Keep every `data-testid` the e2e and unit suites use.** At least: `admin-screen`, `admin-login`, `admin-add`, `add-tab-search`, `add-tab-local`, `add-search-input`, `add-search-submit`, `add-search-result-<id>`, `add-detail-<id>`, `add-install-<id>`, `add-not-ready`, `add-recommended-<id>`, `add-recommended-install-<id>`, `add-recommended-cover-<id>`, `add-local-file`, `add-local-name`, `add-local-start`, `add-local-install`, `install-state`, `install-steps`, `install-files`, `install-speed`, `install-unverified`, `install-error`, `install-resume`, `install-pause`, `install-cancel`, `install-done`, `install-approved`, `test-play-link`, `library-row-<id>`, `library-approve-<id>`, `library-test-<id>`, `library-remove-<id>`, `library-empty`, `saves-game-<id>`, `setup-*`, `login-*`, `parent-gear`. If the per-file rows move behind "Details", keep `install-files` in the DOM (rendered, collapsed) or update the unit test that reads it. Grep `e2e/` and `tests/` before renaming anything.
- **Unit tests that assert parent-area copy** will need updating: `tests/unit/add.test.tsx` (badge text, "1994 · DOS", "Ready to install (Archive runs it in DOSBox)", "Installing…/Installed", "Show to kids"), `tests/unit/admin.test.tsx` (empty library text, "Installing" chip), `tests/unit/settings.test.tsx` (voice switch). Change the test with the copy, on purpose, never just to make it pass.
- **CSS specificity trap.** Today's generic rule `.admin button:where(:not(.ui-bigbutton):not(.ui-homebutton)):hover:not(:disabled)` weighs (0,3,1) and beats single-class component rules on hover (it already caused a white-on-pale primary button once). Wrap the generic button, input and link rules in `:where(...)` so any component class wins.
- **Covers are same-origin only.** The app runs cross-origin isolated (COOP/COEP `require-corp`), so Archive.org images can't be hot-linked. Every cover goes through the relay (`thumbnailRelayUrl()` → `/api/archive/download/<id>/__ia_thumb.jpg`). The relay allows **2 concurrent streams per client** (`server/archive-relay.mjs` and the Worker port), and a running install holds one, so load covers **one at a time** (the existing `coverSlot` in `AddGames.tsx`). Share that slot across Recommended, search results and the detail panel. Never let covers starve an install.
- **Search fields.** Add `creator`, `publisher`, `item_size` and `emulator` to `fl[]` in `searchArchive()` (`src/lib/archive.ts`) and to `ArchiveSearchHit`. Keep the software-only query and the identifier probe. Link paste reuses the existing identifier check (`/^[A-Za-z0-9._-]{1,100}$/`).
- **Install tray** reads `db.installs` live; it must not start or resume anything. Only `resumeInterruptedInstalls()` (app start) and the buttons do that.
- **Shelf by default + test games:** `e2e/helpers.ts switchOn()` returns early when a switch is already on, so the e2e flows keep working for real games. Test games stay off, so their flows still switch them on.
- **Copy:** plain words, no jargon outside Diagnostics (no "OPFS", "persist", "runtime" on other screens). Sentence case. Numbers like "191 MB", "about 2 min left".
- **Accessibility:** real buttons and labels; the shelf switch and settings switches are `role="switch"`; the ⋯ menu is a button with `aria-expanded` and a `role="menu"` popover that Escape closes; focus ring `3px #2B6CB0`; text contrast ≥4.5:1 (muted `#6B5E4A` passes on cream and white); targets ≥44px; respect `prefers-reduced-motion` for bar and switch transitions.
- **Locked guard unchanged:** `AdminLayout` re-checks the unlock window on route change, focus, visibility, input and a timer (SEC-GATE-30S). Keep all of it when restyling.

## Testing loop

Run after each screen, not only at the end:

1. `pnpm typecheck && pnpm lint && pnpm test`. Unit tests are fast; keep them green per screen.
2. `pnpm e2e` (builds and previews on :4173; needs `pnpm exec playwright install chromium`). In a sandbox that can't reach `scummvm.kuendig.io`, `pnpm dev` and `pnpm build` stop in `scripts/fetch-scummvm.mjs`; run `pnpm exec vite` for the admin screens, and run the ScummVM suites where the network allows.
3. **Walk every parent screen in a real browser** at 1366×900 and 1024×768 (the living-room TV and a small laptop), and once at ~600px wide for the stacked menu. Seed data through `import('/src/lib/db.ts')` in the dev server (games in ready / installing / paused / broken states, an install row with partial `bytesDone`, a few log rows). Save shots in `docs/screenshots/walk/` like the earlier walks, and compare each against `design/handoff/screens/`.
4. **Specific checks:**
   - Install a game, go to another admin page and back: the bar only moves forward; the tray shows it everywhere else.
   - **Two tabs:** start an install in tab A, open the app in tab B. B must not start a runner (`activeInstallIds()` empty in B, one set of relay requests), and the bar is monotonic in both. Worth an e2e with two pages in one context and a throttled relay.
   - Install a real game: it lands on the shelf with no extra click; "Take it off the shelf" works; the Library switch matches.
   - Paste `https://archive.org/details/msdos_Richard_Scarrys_Busytown_1993` and a `/download/…` link: the detail opens without a search.
   - Search "magic school bus": covers fill in one by one, and an install running at the same time keeps going (no 503 in the relay log).
   - Storage: the ⓘ opens and closes with mouse, keyboard and Escape; Protect the games reports grant and refusal in words.
   - Diagnostics: both test games install and play; neither appears on the shelf.
   - Read-aloud gone: no `speechSynthesis` call anywhere (grep), the child screens still work with sound effects only.
   - Solar System zoom: on and off, the classroom fills the stage, and a click on a known hotspot opens the right thing.
   - Lock, then type an admin URL: the gate shows; Back to games works.
5. Before calling it done, run the full `pnpm e2e` once more on the final build and note any flakes as measured, like `docs/completion-report.md` does.

## Open questions

| # | Question | Options |
|---|---|---|
| R2-2 | Solar System zoom: on by default once measured, or does the parent turn it on? | on by default · parent turns it on |

## How to keep this file current

Each design round updates the notes, the decisions log, the open questions and any screen that changed; re-export `screens/` from the canvas when a screen changes.
