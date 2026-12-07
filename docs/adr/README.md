# Architecture Decision Records

One file per decision: `NNNN-short-title.md`, numbered in order. Write one whenever we choose a runtime, a
storage/persistence approach, an acquisition method, a hosting/offline approach, or abandon an approach.

**ADRs are append-only.** Never rewrite an accepted ADR's decision. If we change direction, write a NEW ADR
that says what changed and why (with the evidence), set it to `Supersedes: NNNN`, and edit only the old ADR's
Status line to `Superseded by NNNN`. Failed experiments are worth an ADR too ("Rejected").

## Template

```
# NNNN. Title

Status: Proposed | Accepted | Rejected | Superseded by NNNN
Date: YYYY-MM-DD
Supersedes: NNNN (optional)

## Context
What problem, what constraints, what we measured.

## Options considered
Each with evidence (links, test output, screenshots).

## Decision
What we do, exact versions/APIs.

## Consequences
What gets easier/harder, risks, what to test next.

## Evidence
Commands run, results, URLs.
```

## Index
One row per file, in number order. Title and Status are quoted from each ADR's own heading and Status line.

| # | Title | Status |
|---|---|---|
| 0001 | DOS runtime: js-dos 8.5.4, self-hosted, offline-first | accepted (for the DOS / `backend: "dosbox"` path; `dosboxX` verified with a DOS program only, no Windows guest yet; no app code depends on this yet) |
| 0002 | Windows 3.1 CD-ROM games (Magic School Bus 1994–95) in the browser | Proposed (research + headless probes; no Windows guest booted yet) |
| 0003 | Acquisition: can a browser fetch Archive.org downloads directly? | proposed (research complete; implementation of the recommended path pending) |
| 0004 | ScummVM in the browser (WebAssembly) | accepted (spike complete, one open question about the artifact's provenance) |
| 0005 | v86 as Windows 9x runtime candidate and as the exact-save-state runtime | Accepted |
| 0006 | Serving the app and relaying acquisitions on the living-room box | Accepted |
| 0007 | js-dos bundles: layout, packing, serving, persistence | Accepted |
| 0008 | ScummVM in the app: host iframe, OPFS game data, save round trip | Accepted |
| 0011 | Serving hardening: loopback by default, and the CSP the app really runs under | Accepted |
| 0009 | Windows 9x runtime: v86 with state-slot persistence; js-dos/DOSBox-X excluded | Accepted (runtime + persistence model). Milestone-6 sub-step "installer runs in the browser" is **not** demonstrated — blocker and next step in "Blocked". |
| 0010 | ScummVM "Keep going" continues a slot: what a Humongous game lets us do | Accepted (the slot is recorded; auto-loading it is implemented and measured, and stays off for HE games) |
| 0012 | Win9x install and play in the browser: milestone 6 unblocked, and what the builder must add | Accepted (install-in-browser demonstrated for two titles; play needs a 256-colour + 1:1-pointer guest built off-device) |
| 0013 | PWA offline strategy: small precache, install-time engine warm-up, update that never interrupts play | Accepted |
| 0014 | Pointer input into js-dos guests: absolute forwarding from the runtime | Accepted, extended by 0018 |
| 0016 | 256 colours in the v86 guest: vmdisp9x (MIT) is the driver, and three things the builder must get right | Accepted, corrected by its own Update section (driver + licence stand; the `REV_00` INF fix was wrong — the guest reports `REV_02` — and the wizard route cannot work, because a root-enumerated legacy `*PNP0900` owns the desktop at 16 colours. 256 colours **still not achieved in-browser**; one measurement gates it, §14.5) |
| 0017 | Write our own ISO 9660 image at install time (`isoFrom`), and what it bought | Accepted (writer, wiring, mount built, tested and installed; the Windows 3.1 media check it aimed at **still fails**) |
| 0018 | Windows 3.1 guests are pointed with relative mickeys, not with pointer lock | Accepted (measured on a real Windows 3.1 guest: the anchor holds, walks land within 1-2 px, clicks take effect; the game install it is aimed at is blocked on this box's free-space floor) |
| 0019 | Windows 3.1 guests keep taking relative mickeys: VBADOS's INT 33h driver is dead on our wasm, and the driver that replaces it is DOSBox-X's own | Rejected for js-dos 8.5.4 (bit 8 of the INT 33h event word, which `VBMOUSE.DRV` needs for its absolute branch, was clear in 0 of 72 callback events across every `mouse_emulation` the builder can write, with or without js-dos capture; on the guest, interior aims landed 27-299 px off and seven menu clicks measured 0.00 % where the shipping relative route measured 1.63-2.12 % and 83.09 %. The bonus: doslib's `dboxmpi.drv` on `mouse_emulation=integration` measured **0 px at 11 of 12 aims** and 83.04 % on the same restore box - that is the route to install next.) |
