# 0024. A runtime file may come from an uploader's Windows tree when it is digest-pinned and no better donor exists

Status: Accepted
Date: 2026-12-08

## Context

Magic School Bus: Solar System stopped on "Problem loading or finding files" through twelve rounds of work. The
cause turned out to be the registry, not a file. The disc's `SETUP.EXE` registers its OLE server by shelling
`regedit.exe` for `MSPAM.REG`, `OLE2.REG`, `MPLAYER.REG` and `CLEANUP.REG`. The shell-less Windows 3.1 tree we
boot has no `REGEDIT.EXE`, so the server's CLSID was never written. The title's own
`Error getting IMediaInitialization` lookup then failed without opening any file
(spikes/solar-trace, spikes/solar-regdat).

None of our existing donors carries `REGEDIT.EXE`: `win31_nonshell.zip`, `win31-bloat.zip` and both discs. On the
Microsoft distribution disks it appears only as `REGEDIT.EX_`, which is LZ-compressed, and ADR 0021 places only stored
zip members. We range-read the central directories of several hundred Archive.org zips. Exactly one installed tree
has the plain file: item `202507_2025`, `win31.zip`. That is an ordinary uploader's tree, not a Microsoft-published
archive.

## Decision

A recipe may name a source from an uploader's tree under these conditions:

1. **No better donor.** No Microsoft-published or already-used donor carries the file in a form ADR 0021 can place.
2. **Pinned.** The source is pinned by size, sha1 and md5. Install refuses any other bytes.
3. **One member.** Only the one member is taken (`build.files[].member`, CRC-checked against the archive).
4. **Fetched, not stored.** Nothing is vendored: the file is fetched on the user's machine at install time, like the
   game itself.

This round:
- **Source:** `202507_2025/win31.zip`, 13,457,929 B, sha1 `a98f0f6dce9887abfc3e8c9e77f45e383bd96e11`.
- **Member:** `win31/WINDOWS/REGEDIT.EXE`, 32,336 B, CRC `5E0309B0`, sha1 `e8d0dff67a2f7ea9192f3901965addc31f0ec49d`.

The member is an NE executable whose size matches Windows 3.1's `REGEDIT.EXE`.

## Consequences

- Solar System crosses its blocker. Measured through the app (spikes/solar-regedit):
  - `REG.DAT` grows from 17,164 B to 20,951 B and now holds `MSPAM` and the CLSID;
  - the dialog is gone;
  - the classroom and a full-screen room both play.
- **Cost:** each Solar System install fetches an extra 13.5 MB to keep 32 KB.
- **Risk if the item changes:** if the item disappears or its bytes change, the install fails loudly on the digest.
  It never runs a different file. To recover, find another tree with the same sha1, or write `REG.DAT` ourselves
  (spikes/solar-regdat/README.md §6.3 has the SHCC3.10 layout).
- **Scope:** this ADR does not widen what may be vendored. Microsoft binaries stay out of the repository.
