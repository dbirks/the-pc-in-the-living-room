# 0021. A recipe can place one member of a verified zip source into the guest tree (`build.files[].member`)

Status: Accepted
Date: 2026-12-08

## Context

ADR 0020 added `build.files` to put a small app-served binary (`dboxmpi.drv`) into a bundle. Magic School
Bus: Ocean then needed a Microsoft file, `MCICDA.DRV`. Without it the disc stops on "CD Audio MCI driver not
installed" (docs/screenshots/msb-ocean/20-error.png). The shell-less `win31_nonshell.zip` we boot from names
`CDAudio=mcicda.drv` but does not carry the file. The emularity `win31-bloat.zip` (9,012,405 B, Archive.org)
does carry it, but booting from that tree aborts the wasm. Being a Microsoft file, it may not be vendored
into the repo the way the LGPL driver was.

## Decision

`build.files[]` takes an optional `member`: a path inside a **zip recipe source**. The source is fetched at
install time and verified like any other source (declared size, digest). The builder reads only that entry
out of the zip, checks its CRC against the archive, caps it at `RECIPE_FILE_CAP`, and packs it verbatim at
`path`. Nothing else from that zip enters the bundle. It fails loudly when the source isn't a zip, the
member is missing or unsafe, or the CRC disagrees. Unit tests in `tests/unit/jsdos-builder.test.ts`.

`msb-ocean` uses it for `c/WINDOWS/SYSTEM/MCICDA.DRV` (13,824 B in the installed bundle).

## Consequences

- Third-party OS files reach the guest without being committed: they travel as verified install-time
  sources, like every other piece of commercial media.
- The install downloads the whole 9 MB zip to keep one 14 KB file. That's acceptable at this size. A larger
  donor would need a Range-read of the zip's central directory, which we have not built.
- The next Ocean blocker is a cold launch that wants the Video for Windows 1.1 runtime (internal error #300,
  docs/screenshots/msb-ocean/65-restart-game.png). It's a candidate for the same mechanism (see
  research/compatibility/msb-ocean.json).
