# doslib Windows 3.1 mouse driver for DOSBox-X (`dboxmpi.drv`)

What is here and where every byte came from — this file is the LGPL-2.1 source offer for
`dboxmpi.drv` and `oemsetup.inf`; `LICENSE` is the licence text that must travel with them.

| file | bytes | sha256 |
| --- | --- | --- |
| `dboxmpi.drv` | 1,470 | `b14b4a116567e0f780a6548dedd0cb30f8e32e62a056f2ab3594cf27a9f76b18` |
| `oemsetup.inf` | 331 | `41467f488c88185ac58e22e9a108d290bd418812e9b84bccf1b6b9ed7f1a17e5` |

* **Project:** doslib ("Hackipedia DOSLIB"), by Jon Campbell — <https://github.com/joncampbell123/doslib>
* **Licence:** LGPL-2.1 (the project's licence field; `LICENSE` next to these files is the text).
* **Release:** tag `doslib-20250729` (released 2025-07-29, commit
  `473980b3f58d2dc4a6e614b843aba1cec4c03df1`).
* **Asset:** the release publishes **no per-file downloads** — the drivers ship only inside the
  single binary tarball
  `doslib-20250729-110756-commit-473980b3f58d2dc4a6e614b843aba1cec4c03df1-binary.tar.xz`
  (≈ 221 MB), downloadable from
  <https://github.com/joncampbell123/doslib/releases/tag/doslib-20250729>.
* **Upstream path inside that tarball:** `doslib/windrv/dosboxpi/bin/win31/dboxmpi.drv` and
  `doslib/windrv/dosboxpi/bin/win31/oemsetup.inf` (the tarball unpacks a top-level `doslib/`
  folder; the tar listing of the extract that produced these two files is byte-agreeing with
  those paths). The same folder also carries `buildall.sh`, which builds the driver from the
  matching source under `windrv/dosboxpi/` of the same tag — that tag is the Corresponding
  Source for the LGPL.
* **Why we vendor 1.8 KB instead of fetching the tarball:** the app installs games off
  Archive.org with no code execution at install time, and a 221 MB tarball streamed to keep two
  small files would be the whole download budget of a game install. See
  `docs/adr/0020-win31-integration-driver.md` (and the measurement it supersedes into,
  `docs/adr/0019-win31-int33-pointer.md`).

`dboxmpi.drv` is "DOSBox-X Mouse Pointer Integration": a Windows 3.1 mouse driver that talks to
DOSBox-X's emulated integration device (`[cpu] integration device=true`) rather than to INT 33h,
so it consumes the absolute pointer positions the runtime already sends. `oemsetup.inf` is the
Windows Setup driver-package file for it (`x:*vmd`, i.e. it installs as the `*vmd` driver slot);
this app patches `[boot] mouse.drv=dboxmpi.drv` into `SYSTEM.INI` directly instead of running
Setup.
