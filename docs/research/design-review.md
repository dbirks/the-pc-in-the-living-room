# Design review: docs/design.md against child-UI research

Reviewed `docs/design.md` against published child–computer-interaction research and kids-app design guidelines.
Focus: the 6–8 band, which NN/g insists on treating as its own age group rather than "kids" in general. Nothing
here was tested with real children; treat every change as a hypothesis for the acceptance walk.

## 1. Evidence used

1. NN/g, *Design for Kids Based on Their Stage of Physical Development* — 6–8s: gross motor skills dominant,
   fine motor limited; touch and trackpad preferred over mouse; dragging/scrolling/small clicks hard;
   **≥ 2 cm × 2 cm touch targets** for young children (4× the 1 cm adult guideline); small targets + punishing
   mis-taps make kids quit. <https://www.nngroup.com/articles/children-ux-physical-development/>
2. NN/g, *Designing for Kids: Cognitive Considerations* — state the goal *and* how to reach it; kids interpret
   instructions literally (told "use the mouse", a 7-year-old abandoned her trackpad and left); audio alone is
   not remembered (PBS Kids audio explanation was blocked and unheard); errors cost kids more cognitive load.
   <https://www.nngroup.com/articles/kids-cognition/>
3. NN/g, *Children's UX: Usability Issues* — kids read tentatively, need 14 pt (~19 px) type for young children,
   avoid scrolling for young kids, redundant navigation is *very* confusing, they "mine-sweep" (tap everything),
   they shrug off broken games but move on, and they struggle to interpret error messages. Parent content should
   be buried where kids don't click — plain text-only footers worked. <https://www.nngroup.com/articles/childrens-websites-usability-issues/>
4. Hourcade, *Interaction Design and Children* (and the UMD pointing study behind it) — to hit targets as
   accurately as adults do at 16 px, 5-year-olds need 32 px and 4-year-olds 64 px (64 px suggested as a practical
   floor); children are *less patient* than adults and switch away without rapid feedback.
   <http://www.cs.umd.edu/hcil/trs/2003-21/2003-21.pdf>, <https://jphourcade.com/book/child-computer-interaction-first-edition.pdf>
5. Hiniker et al., *Hidden symbols: how informal symbolism in digital interfaces disrupts usability for
   preschoolers* (IJHCS 2016) — mapping a symbol to its referent is a learned skill; **embellishing a symbol with
   visual detail makes it harder for children to read as a symbol**; 44 % of popular kids' apps used symbolic
   elements (progress bars, cartoon hands) that were inaccessible to part of their audience.
   <http://faculty.washington.edu/jkientz/papers/Hiniker-HiddenSymbols-IJHCS2016.pdf>
6. Sesame Workshop / Joan Ganz Cooney Center, *Best Practices: Designing Touch Tablet Experiences for
   Preschoolers* — **time-outs: a suggestion after 3–5 s of inactivity in stories, 6–8 s in games**; text-based
   Help is useless for non-readers; parent sections must be dull and behind a baby gate; double-tap is acceptable
   *only* to prevent accidental navigation / gate parent content; register input on touch-down, not lift, because
   kids tap hard and repeatedly until they see proof; hot spots must be large and isolated, and kept away from the
   bottom edge where wrists rest; wrong answers get 3 levels of escalating encouragement.
   <https://joanganzcooneycenter.org/wp-content/uploads/2020/02/SesameWorkshop-2012.pdf>
7. Google, *Building for kids — Designing engaging apps* — keep navigation always visible, use common icons
   (home, play, back), avoid text-only buttons, combine sound + visual + text for every action, "create
   encouraging errors", gate parental controls with a challenge only an adult can answer.
   <https://developers.google.com/building-for-kids/designing-engaging-apps>
8. Apple, App Store Review Guideline 1.3 (Kids Category) / *Design safe and age-appropriate experiences* —
   parental gate required for anything leaving the child experience. <https://developer.apple.com/app-store/review/guidelines/>
9. Chiasson & Gutwin, *Design Principles for Children's Technology* — interfaces must be primarily visual; audio
   helps only if the child never has to convert speech into writing.
   <https://chorus.scs.carleton.ca/wp-content/papercite-data/pdf/chiasson2005design-tr.pdf>

## 2. Section-by-section

**Principles.** Keep 1, 2, 4, 5, 7 — they match the literature. Changes:
- Principle 6 (feedback): feedback must fire **on pointer-down**, not on click/up (Sesame). Keep the 400 ms
  debounce for *activation*, but the squish + pop must be immediate — a debounced button feels broken to a kid
  who already tapped three times, and unresponsive UI is what makes them leave (Hourcade).
- Principle 3: "Home top-left, 88 px" is good (Google: common icons, always visible), but pair it with a
  **back** affordance somewhere; NN/g found young children don't use the browser back button at all, so
  keyboard/mobile users need an on-screen equivalent.
- Add a principle: **every child-facing sentence has an audio equivalent.** Our own acceptance walk asks
  "is there a sentence I must read?"; today there are seven of them.
- Target sizes: 88 px minimum is right for touch (≈ 23 mm). But 48 px gear (12.7 mm) and the 26 px tile label
  are the exceptions that break the rule; minimum *text* 24 px is above NN/g's ~19 px floor — keep.

**Game Shelf.** Keep: pictures-first tiles, ▶ badge (a recognised icon), recent-first, sun focus ring, lift on
hover. Change:
- Tiles 2–4 per row means the shelf scrolls on most screens; NN/g/Sesame say young kids avoid vertical scroll and
  important interactive things must be on screen at load. Use **horizontal pages of 2–4 big tiles with huge
  ◀ ▶ arrows**, one page visible, no vertical scroll.
- "optional: speak the name on focus" → make it **on pointer-enter/pointer-down** (a kid who can't read will not
  tab-focus anything) and always speak the name + state on first visit of a session.
- Bottom-right gear at 40 % opacity is both too small to hit and too interesting to ignore (see §3.2).
- Empty shelf is a dead end: the child has no button except the thing they can't recognise. Give a big
  "Go outside / ask a grown-up" picture with Twinkle and an audio line.

**Get Ready.** Keep "Keep going" with the real snapshot — that is a *literal* representation, exactly what
Hiniker recommends over a symbolic one. Changes:
- A progress bar is symbolic; it is fine at 7–8, but keep it **minimal, un-embellished, and monotonic** (Hiniker's
  finding that decoration raises cognitive load). A fat bar + game art fading in behind it is better than Twinkle
  bouncing in front of it.
- "> 20 s" is optimistic for a DOS CD image on a Pi; speak the line at 3 s and keep something moving — children
  read a static frame as "broken".
- "Start over" with no confirmation is right *because* the old save is kept; keep, but say so on the parent side.

**Playing.** Keep letterboxing and the corner Home button. Change: the "semi-transparent until the mouse is near"
reveal is hover-based and does not exist on a touchscreen — the 7–8 group's preferred device (NN/g). On
coarse-pointer devices show it always at ~60 %; never rely on `:hover` for a way out.

**"All done?" overlay.** See §3.1.

**Trouble.** Right instinct (no codes, one Home button), incomplete: NN/g observed kids try 2–3 quick fixes then
leave. So give the child something to *do* ("Try again" big button, Twinkle saying "Let's try one more time"),
and after two failures show the grown-up message — don't strand them on a screen whose only exit is Home.

**Parent side.** The gear is the child-side problem, not the admin screens. Add a real **parental gate** (an
arithmetic question or "type this word from the picture"), not just a password, before *showing* the password
field — that is what Apple 1.3 / Google both require, and it prevents a 7-year-old who guessed the gear from
sitting on a password box. Keep "no lockout drama".

## 3. The four questions asked

### 3.1 Is "All done?" understandable to a 7-year-old who can barely read?
No, as written. Problems: (a) it is a yes/no question, and neither button says "yes" or "no" — the mapping between
the question and the two coloured rectangles must be inferred; (b) the words are the whole message, with no audio;
(c) "🏠 Home" is symbolic and "▶ Keep playing" is partly symbolic, and a 🏠 inside a game is a *second* meaning of
a symbol the child is still learning; (d) kids mine-sweep, so whichever button is "focused by default" is the one
that gets hit by an Enter/mash. Fixes: title it as an imperative pair with audio — left big blue "Back to my games"
(house + shelf picture), right bigger green "Keep playing" (play triangle + game art thumbnail); speak
"Keep playing, or go back to your games?" when it opens; keep right-side focus (good, and matches left-to-right
exit conventions). Confirm the choice with a 1 s squish + pop before leaving.

### 3.2 Is a gear the right parent entry?
No. A gear is an abstract, informal symbol (Hiniker: expect failure below ~8), a *high-interest* thing for a
kid who taps everything, and 48 px is half the child touch-target floor. Sesame explicitly says the parent icon
must not be enticing, and NN/g's tested solution for hiding parent content from kids was boring plain text. Use a
small grey **word** — "Grown-ups" — bottom-centre, plain text, no icon, ~44 px tall tap area inside a 48 px
padding so parents with mice can hit it, and require a parental gate on the next screen. Keep it out of the bottom
right corner (Sesame: wrists/hands rest on the bottom edge; it is also where a kid's thumb lands on a touchscreen).

### 3.3 What should happen if the child idles?
Something, and it should be small, one-off, and skippable. Sesame's measured guidance is a hint after **6–8 s of
inactivity in games**; our design has no idle behaviour at all, so the child shelf can sit silent forever and the
only feedback is Twinkle bouncing. Propose three tiers: (1) shelf, 10 s no tap — Twinkle blinks, glows, and speaks
the name of the most-recently-played tile once; (2) 30 s — she points at it (arrow + ring) and says "Tap the
picture to play"; (3) inside a running game — **nothing**: the emulator is the child's activity, an idle timer that
pauses or dims mid-game is a worse failure than a paused DOS game. Exception: after 5 min idle with the game
running, autosave, dim to a "Still playing?" screen with the two familiar buttons, so walking away can't corrupt a
save. Repeat the nudge at most twice, never louder (Google: avoid unnecessary distractions).

### 3.4 Should tiles speak their names?
Yes — not optional. The product's own premise is "should never *need* to read", and both Google and Sesame require
sound + visual + text for every action; the PBS Kids Puppy Quest failure NN/g cite is exactly an unheard audio
prompt. Constraints: it must be speech over an unlocked AudioContext (we already unlock on the launch tap),
interruptible, one utterance per tile, never looping, ducked under game audio, and switchable off in the parent
area. Speak the state too ("Math Blaster — keep going?") on the Get Ready screen.

## 4. Top 5 changes, ranked

1. **Audio for every child-facing word**: shelf tiles (pointer-down), overlay prompt, loading line, trouble
   screen. Everything currently readable-only becomes hearable. (Principles 4/6, Shelf, Get Ready, overlay.)
2. **Fix the parent entry**: replace the 48 px gear with a dull grey "Grown-ups" text link, bottom-centre, behind a
   parental gate; move the lock/unlock UI out of the child flow entirely.
3. **Make the overlay a pair of labelled actions, not a question**: "Back to my games" / "Keep playing",
   with the game's own thumbnail, spoken aloud, right side still default.
4. **Kill vertical scroll on the shelf**: one page of 2–4 big tiles + ◀ ▶ arrows, everything visible on load;
   raise the child minimum touch target to 88 px *everywhere* (no 48 px exceptions).
5. **Add idle nudges (10 s / 30 s, twice, skippable) + hover-free Home reveal** on coarse-pointer devices, so a
   child who can't read still gets guided and never loses the way out.

## 5. Not verified

No child testing; nothing here was run in the browser. NN/g's 2 cm figure and Sesame's time-outs come from
touch/tablet studies while our primary device is a mouse/TV PC — re-measure on real hardware (2 cm ≈ 76 CSS px; 88 px passes). Sesame is preschool-focused (2–5); where it clashes with NN/g's 6–8 findings, follow NN/g.
