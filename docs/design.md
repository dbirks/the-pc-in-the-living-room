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

Visual language: warm cream background (#FFF7E8), chunky rounded cards (28 px radius) with a solid drop shadow
(0 8px 0), saturated but friendly colours (blue #2B6CB0 primary, green #48BB78 for Go/Play, sun #F6C343
focus/highlight, berry #E5546B used sparingly), rounded system font, minimum text 24 px, minimum touch
target 88 px. Our mascot is an original smiling yellow star ("Twinkle"), drawn in SVG; no game IP in the UI
except each game's own cover art/screenshot as its tile picture.

## Child flow

```
Game Shelf ──tap tile──▶ Get Ready ──auto──▶ Playing ──Home/Esc──▶ "All done?" ──▶ Game Shelf
                           │ (if saved)                               └─ Keep playing ─▶ Playing
                           └▶ Keep going / New game
```

### Game Shelf (`/`)
- Top bar: Twinkle + "My Games" (decorative). Bottom-right: a small grey gear (48 px, 40 % opacity) for
  grown-ups → parent lock screen.
- Grid of game tiles, 2–4 per row depending on width. Tile = cover picture (4:3, ≥ 280 px wide),
  name below in 26 px bold, max 2 lines. A small green ▶ badge on the picture. Tiles of games played recently
  first. Tile hover/focus: lift + sun-coloured ring; optional: speak the name (speechSynthesis) on focus.
- Empty shelf: big Twinkle with "No games yet!" and "Ask a grown-up to add some." (no button for the child
  other than the gear).

### Get Ready (`/play/:gameId`, before the game is visible)
- If there is a saved spot: two choices. Big green **"Keep going"** card with the snapshot thumbnail of where
  they left off, and a smaller blue **"Start over"** card. Start over asks nothing more but keeps the old
  save as a backup generation (the parent can restore it).
- Otherwise go straight to loading: the game picture with Twinkle bouncing and a fat progress bar
  ("Getting your game ready…"). Audio unlock happens on the tap that started the game.
- If loading is slow (> 20 s), add a calm line: "Almost there!" Never a spinner alone.

### Playing
- Game canvas fills the screen, letterboxed and aspect-correct (4:3), pixel-crisp scaling.
- Top-left corner outside the game picture: round Home button (88 px), semi-transparent until the mouse
  is near it. It never covers the game picture. Esc does the same.
- The game gets keyboard/mouse; pointer capture is released when the menu opens.

### "All done?" overlay
- Dims the game (paused). Two huge buttons far apart: left **🏠 Home** (blue), right **▶ Keep playing**
  (green, focused by default so an accidental Enter/Space continues the game).
- Choosing Home: shows "Saving…" with Twinkle for as long as the save takes, then returns to the shelf.

### Trouble ("needs a grown-up")
- Friendly Twinkle with a bandage, "Uh-oh! This game needs a grown-up.", one big Home button.
  The technical detail goes to the parent Diagnostics log, never on this screen.

## Parent side (plain and efficient, behind a password)

- **Lock screen** (`/admin/login`): password field + Unlock. "Back to games" link. Wrong password: a gentle
  shake, no lockout drama. Session unlock lasts 15 minutes or until "Lock" is pressed / the child shelf is opened.
- **First-run setup** (`/setup`, only when no password exists): 1) welcome, 2) create password (twice, ≥ 4 chars),
  3) "Add your first game" → Add Games.
- **Admin nav** (left sidebar): Library · Add games · Saves & backups · Storage · Diagnostics · Lock.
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

## Acceptance walk (what I check in the browser, as a 7-year-old)
- From a cold start can I find and start my game in ≤ 2 taps without reading?
- If I mash the tile 10 times, does exactly one game start?
- In the game, can I always see how to get home? Does Home ask me in a way I understand?
- When I come back, does "Keep going" put me where I was (where supported)?
- Is there any screen with no way out, any English-only sentence I must read, or a scary message?
