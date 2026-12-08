# Retro Learning — interface design

Who uses it: a 7–8-year-old on the living-room PC or a Raspberry Pi (mouse, maybe a touchscreen, big TV/monitor),
and a parent who sets things up now and then. The child can read a little but should never *need* to.

## Principles (child side)

1. **Pictures first.** Every choice is a big picture. Words are short labels under it, never instructions.
2. **One obvious thing to do per screen.** One big bright button; anything else is smaller and calmer.
3. **Home is always one tap away** and always in the same place (top-left round house button, 88 px).
4. **Nothing scary.** No error codes, no "failed", no dialogs with OK/Cancel. Problems become
   "This one needs a grown-up" with a friendly picture and a Home button.
5. **Safe to mash.** Repeated taps never stack screens, start two games, or skip a confirmation by accident.
   Buttons debounce (400 ms); the in-game menu's two choices sit far apart.
6. **Feedback for every tap.** Buttons squish (scale .96) and make a soft "pop" (generated with WebAudio,
   no audio files). Loading always shows motion so a wait never looks frozen.
7. **Remember where I was.** Leaving a game saves automatically. Coming back offers "Keep going".
8. **Every child-facing sentence is also spoken.** A 7-year-old who can barely read must never have to read a
   sentence to use the app, so every screen says its own line out loud (`src/ui/speech.ts`,
   `window.speechSynthesis`, English voice, rate 0.95, pitch 1.1). Speech is interruptible, never queues more than
   one line, stops on route change, and a grown-up can switch it off (settings key `speech`, default on).
   Evidence: NN/g's PBS Kids failure (audio alone is not remembered, but text-only is worse for non-readers),
   Google "combine sound + visual + text for every action", Sesame "text-based Help is useless for non-readers".

Visual language: warm cream background (#FFF7E8), chunky rounded cards (28 px radius) with a solid drop shadow
(0 8px 0), saturated but friendly colours (blue #2B6CB0 primary, green #48BB78 for Go/Play, sun #F6C343
focus/highlight, berry #E5546B used sparingly), rounded system font, minimum text 24 px, minimum touch
target 88 px. Our mascot is an original smiling yellow star ("Twinkle"), drawn in SVG; no game IP in the UI
except each game's own cover art/screenshot as its tile picture.

## Child flow

```
Game Shelf ──tap tile──▶ Get Ready ──auto──▶ Playing ──Home/Esc/5 min idle──▶ "Stop playing?" ──▶ Game Shelf
                           │ (if saved)                                        └─ Keep playing ────▶ Playing
                           └▶ Keep going / New game
```

### Game Shelf (`/`)
- Top bar: Twinkle + "My Games" (decorative). Bottom-centre: the grown-up door is a plain grey **word** —
  "Grown-ups" — 16 px `#6B7280` (`--muted`; the visual review found #9CA3AF read as disabled), no icon, no shadow, inside a 44 px-tall tap area (`data-testid="parent-gear"`
  for the tests). A gear is an abstract symbol a 7-year-old minesweeps and a 48 px round button is half the
  child touch floor; boring text is what NN/g measured as actually keeping kids away from parent content, and
  bottom-centre keeps it off the bottom-right corner where a child's hand lands (Sesame).
- Grid of game tiles, 2–4 per row depending on width. Tile = cover picture (4:3, ≥ 280 px wide),
  name below in 26 px bold, max 2 lines. A small green ▶ badge on the picture. Tiles of games played recently
  first. Tile hover/focus: lift + sun-coloured ring.
- **A tile says its own name**: 300 ms after the pointer enters or the tile takes focus (debounced, so sweeping
  the mouse across the shelf is quiet, and cancelled if the pointer leaves first), and again on press as
  "«Title»! Let's go!" before the screen changes.
- **Idle nudges** (skippable, at most twice per visit, never louder; any pointer/key input restarts the clock):
  - 10 s of no input: Twinkle wiggles and says "Tap a picture to play!".
  - 30 s after that: the most recently played tile gets a pulsing sun ring (CSS box-shadow, `data-nudged="on"`).
  - Inside a running game the shelf's timers do not apply; the only in-game idle rule is the 5-minute pause below.
- Empty shelf: big sleepy Twinkle with "No games yet!" and "Ask a grown-up to add some.", spoken once when shown
  ("No games yet! Ask a grown-up to add some.") — the child has no button here, so the screen must say what it is.

### Get Ready (`/play/:gameId`, before the game is visible)
- If there is a saved spot: two choices, spoken as "Keep going, or start over?" when the screen appears.
  The big green **"Keep going"** card (≥ 540 px wide) sits on the **right** with the snapshot thumbnail of where
  they left off; a smaller **plain white** **"Start over"** card (300 px, grey glyph, no colour) sits on the left.
  Continue on the right is the same rule as the pause overlay, so a child learns one gesture. Start over asks
  nothing more but keeps the old save as a backup generation (the parent can restore it).
- Otherwise go straight to loading: the game picture with Twinkle bouncing and a fat progress bar
  ("Getting your game ready…"), spoken once as "Getting your game ready!". Audio unlock happens on the tap that
  started the game.
- **Home is on this screen and on the loading screen** (`loading-home`, the same 88 px round house top-left;
  fully opaque here — on these two screens it is the only way out, not a thing that must not distract from a game
  picture). A choice screen or a loading screen with no way out is the same bug.
- If loading is slow (> 20 s), add a calm line: "Almost there!" Never a spinner alone.
- **The launcher cover**: a recipe whose launcher the app presses for the child (`launchSteps`,
  ADR 0025) stays behind this same loading screen — opaque, with the round Home button — until the
  last step has run (≈3½ min on Math Blaster 6-9): pressing a launcher *is* loading. The bar walks
  one notch per step; the child's keys are swallowed and their taps land on the cover, so neither
  reaches the guest nor cancels the script; Home works and leaves as it does anywhere on this screen.
  When the script ends the cover comes down and the game gets the keyboard — and if it ends early
  for any reason short of Home, the cover still comes down, because a loading screen with no game
  behind it is a dead end. See ADR 0025's update.
- **Home while loading** asks nothing and shows no overlay: nothing has been played, so there is nothing to save.
  It stops the start — an in-flight `start()` is stopped the moment it resolves, and the half-booted engine's own
  surface is torn out of the DOM so no orphaned iframe/worker survives — and goes straight back to the shelf. Ten
  taps, one navigation.
- **Loading watchdog**: if the runtime's `start()` has not resolved after **90 s** *and* no progress event arrived
  in the last **45 s**, the game is not coming — the child lands on Trouble, and the runtime kind, the last
  progress fraction and both timeouts go to the parent Diagnostics log. A progress event resets the 45 s clock only,
  and the watchdog only ever looks after the 90 s mark, so a 371 MB bundle that spends minutes moving bytes is
  never interrupted — a start that keeps reporting progress is honest about being slow, and this watchdog is for
  the dead kind (both adapters keep their own longer boot timeouts behind it).
- Tests shorten both clocks through `window.__RL_WATCHDOG_MS`, read once per launch and honoured only when set —
  production always runs on 90/45.
- **Any start that rejects, any runtime `onTrouble`, and the watchdog all land on the Trouble screen.** This was
  the bug found walking the production build (`docs/screenshots/walk/before/02-loading-stuck-no-home.png`): the
  wasm failed to fetch, `start()` never resolved, and the child sat on "Getting your game ready…" at 0 % with no
  button on the screen.

### Playing
- Game canvas fills the screen, letterboxed and aspect-correct (4:3), pixel-crisp scaling.
- Top-left corner outside the game picture: round Home button (88 px), semi-transparent until the mouse
  is near it. It never covers the game picture. Esc does the same.
- The game gets keyboard/mouse; pointer capture is released when the menu opens.
- **Nobody came back**: 5 minutes of no keyboard/mouse input on the play screen opens the pause overlay
  (the game is paused, nothing is lost — Home has always saved on the way out). "Keep playing" resumes
  instantly. This is the emulator-side counterpart of the shelf nudges; it never fires while the menu,
  Get Ready or a loading screen is showing.
- **"My saved game"** (the resume hint, `src/child/ResumeHint.tsx`): when the child chose *Keep going* and the
  running game only loads through its **own** save panel — Humongous titles, measured in `docs/adr/0010`, where
  the engine refuses a start-up load and the panel is reached with `L` — one big sun-yellow button (38 % of the
  stage, ≥ 96 px tall, solid shadow) floats bottom-centre over the game picture 4 s after the first frame: an
  ORIGINAL pictogram (rounded folder + star + curved back arrow, no game IP) and the label "My saved game",
  spoken once as "Tap the star to go back to your saved game!". It pulses once (600 ms) and then holds still.
  Tapping it presses the game's Load key and the button is gone for good; the child taps a slot *picture*, so
  nothing had to be read. It also disappears by itself after 60 s, when the pause overlay opens, or the first
  time the child plays on — one hint per session, and never on *Start over*, nor for a runtime without a load
  screen of its own (a js-dos snapshot just continues). It never takes the keyboard from the game;
  `data-testid="resume-hint"`, `window.__RL_FORCE_RESUME_HINT` (read once, honoured only when set) fakes the
  two save conditions so the button can be photographed on the demo, which cannot save.

### "Stop playing?" overlay (the in-game pause)
- Not a question with two unlabelled answers: the title is a bold dark "Stop playing?" (≈30 px, #1f2937; the visual review found the old small grey one too faint, and the game picture behind the dim is hidden while the card is up) and the two buttons say
  what they do. Left: blue **"Back to my games"** with a house icon. Right, bigger (xl): green
  **"Keep playing"** with ▶ **and the game's own cover picture**, so the button means "this game", not a symbol.
- Opening it pauses the game, dims it, and speaks "Keep playing, or back to your games?". The right button keeps
  default focus, so an accidental Enter/Space continues the game.
- Choosing Back to my games: shows "Saving…" with Twinkle for as long as the save takes, then returns to the shelf.

### Trouble ("needs a grown-up")
- Friendly Twinkle with a bandage, "Uh-oh! This game needs a grown-up." spoken as "Uh-oh. This game needs a
  grown-up.", one big Home button. The technical detail goes to the parent Diagnostics log, never on this screen.

## Parent side (plain and efficient, behind a password)

- **Lock screen** (`/admin/login`): password field + Unlock. "Back to games" link. Wrong password: a gentle
  shake, no lockout drama. Session unlock lasts 15 minutes or until "Lock" is pressed / the child shelf is opened.
- **First-run setup** (`/setup`, only when no password exists): 1) welcome, 2) create password (twice, ≥ 4 chars),
  3) "Add your first game" → Add Games.
- **Admin nav** (left sidebar): Library · Add games · Saves & backups · Storage · Diagnostics · Settings · Lock.
- **Speech switch**: the child's voice is on by default; the parent area stores `settings['speech'] = false` to
  silence it (`setSpeechEnabled()` in `src/ui/speech.ts` is the API; the toggle lives on the Settings page).
- **Library** (`/admin/library`): table of installed games: picture, name, status chip (Installing / Ready /
  Needs attention), "Show to kids" switch (approval), Test play, ⋯ (verify files, repair/reinstall, remove).
- **Add games** (`/admin/search`):
  - *Recommended* tab: our curated recipes for the target games, each with edition, size, runtime, an honest
    compatibility badge (e.g. "Tested: plays + saves" / "Starts, saving untested" / "Not working yet") and
    an **Install** button that does every step automatically (download → check → set up).
  - *Search Archive.org* tab: search box, results with year/platform, open an item to pick files, Install with
    a chosen runtime template.
  - *From this computer* tab: choose a file (zip/iso/cue+bin) for when downloads are blocked.
- **Install progress** (`/admin/install/:id`): steps with checkmarks (Download, Check files, Set up, Ready),
  bytes/speed, Pause/Resume/Cancel. Survives closing the tab: reopening continues or offers Resume.
- **Saves & backups**: per game save generations (last 3), restore, export all saves to a file, import.
- **Storage**: used/available, per game size, request persistent storage.
- **Diagnostics**: runtime versions, recent errors with details, copy-to-clipboard.
- **Settings** (`/admin/settings`): Child's voice switch (`settings['speech']` via `setSpeechEnabled()`, with a
  "Test voice" button), change password (verify current → set new, inline result, never logged), and
  "Lock the grown-up area now". Speech only ever uses voices that run on this computer (`localService`); if the
  platform offers only online voices the child side stays silent rather than send text away.

## Acceptance walk (what I check in the browser, as a 7-year-old)
- From a cold start can I find and start my game in ≤ 2 taps without reading?
- If I mash the tile 10 times, does exactly one game start?
- In the game, can I always see how to get home? Does Home ask me in a way I understand?
- When I come back, does "Keep going" put me where I was (where supported)?
- Is there any screen with no way out, any English-only sentence I must read, or a scary message?
- With the sound on and my eyes shut, can I still get from the shelf into a game and back out? (Every child-facing
  sentence has an audio equivalent; nothing on the child side is text-only.)
- If I sit in front of the shelf for 40 s, does something small and skippable happen — and does it stop happening
  after twice? If I walk away mid-game for 5 minutes, does it come back paused rather than corrupt?
- Is the grown-up door boring? (A grey word, not a gear a child would tap out of curiosity.)
