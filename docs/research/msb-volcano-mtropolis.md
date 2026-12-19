# MSB Volcano Adventure — mTropolis research

Research date: 2026-12-19 (UTC). This was a source/text investigation only: no game media or ISO was downloaded and no emulator was run. The ISO comparisons below come from the existing range-probe evidence in `research/compatibility/msb-volcano.json` (dated 2026-12-11); they were not re-fetched for this report.

## Verdict

**Still unsupported.** The sole `msb_volcano` entry in current ScummVM master is Windows/English, has `MetaEngineDetection::GAME_NOT_IMPLEMENTED` and `ADGF_UNSUPPORTED`, and has neither `ADGF_TESTING` nor `ADGF_UNSTABLE`. The latest GitHub release is **v2026.4.0**; its Volcano entry and boot script are unchanged from current master. Thus this is not testing-only in master and is not playable in release v2026.4.0 through the normal ScummVM launch path.

The unsupported flag is a launch bar, not just a label: `AdvancedMetaEngineBase::createInstance` maps it to `kUnsupportedGame`, calls `Engine::errorUnsupportedGame`, and returns `Common::kUserCanceled` (`engines/advancedDetector.cpp`, lines 205–211 and 1178–1180 at the master commit below). The existence of a boot function therefore does not make the game playable.

## Source pins and recent history

| Snapshot | Commit / release | Primary sources |
|---|---|---|
| Current `master` when queried | `0ef7f60d6b6802433aca121d1a71e872ef9475b8` (2026-12-17) | [detection_tables.h](https://raw.githubusercontent.com/scummvm/scummvm/0ef7f60d6b6802433aca121d1a71e872ef9475b8/engines/mtropolis/detection_tables.h), [boot.cpp](https://raw.githubusercontent.com/scummvm/scummvm/0ef7f60d6b6802433aca121d1a71e872ef9475b8/engines/mtropolis/boot.cpp) |
| Latest release returned by the API | **v2026.4.0**, published 2026-10-11; release commit `7d2709da5136866589f7602f5f5a7b17de03420e`; zero release assets | [release API](https://api.github.com/repos/scummvm/scummvm/releases/latest), [release page](https://github.com/scummvm/scummvm/releases/tag/v2026.4.0), [tag detection_tables.h](https://raw.githubusercontent.com/scummvm/scummvm/v2026.4.0/engines/mtropolis/detection_tables.h), [tag boot.cpp](https://raw.githubusercontent.com/scummvm/scummvm/v2026.4.0/engines/mtropolis/boot.cpp), [release-commit detection_tables.h](https://raw.githubusercontent.com/scummvm/scummvm/7d2709da5136866589f7602f5f5a7b17de03420e/engines/mtropolis/detection_tables.h) |

The release-tag and release-commit detection files were fetched separately and compared with the master snapshots. `detection_tables.h` is byte-identical between master commit `0ef7f60…` and release commit `7d2709…` (SHA-256 `f573eb9b962a62ed699a7f9e8df8be2b4cf1397319a0640efe35658d0b1da917`); `boot.cpp` is also byte-identical (SHA-256 `a5e29e8c99649cbf6e07ee1653323a182a538c5ce7a361d155fd2a184f67cbe5`).

The requested history query was:

`gh api repos/scummvm/scummvm/commits?path=engines/mtropolis/detection_tables.h&per_page=20`

([API URL](https://api.github.com/repos/scummvm/scummvm/commits?path=engines/mtropolis/detection_tables.h&per_page=20)). I inspected all 20 commit snapshots, not just commit messages. The entry first appears in [`65288389a21d8cc9901abb217755e187ce6e3f15`](https://github.com/scummvm/scummvm/commit/65288389a21d8cc9901abb217755e187ce6e3f15) (2024-07-30), already with `ADGF_UNSUPPORTED` and the same two active file hash/size records. [`caacb4d1e4d79b36f194a6f5a124d878c5463ec4`](https://github.com/scummvm/scummvm/commit/caacb4d1e4d79b36f194a6f5a124d878c5463ec4) and [`65c042904506c5400a832324e8a15df5fa681209`](https://github.com/scummvm/scummvm/commit/65c042904506c5400a832324e8a15df5fa681209) change only the description from “Missing game code” to “Game not implemented” and then to `MetaEngineDetection::GAME_NOT_IMPLEMENTED`. Every later snapshot in that 20-commit result retains `ADGF_UNSUPPORTED` and the same active hash/size records, including [`7122f04c93c131699477b9077811dcba126b4c27`](https://github.com/scummvm/scummvm/commit/7122f04c93c131699477b9077811dcba126b4c27) (promote some titles) and [`1d7b13c116674e354d385e9487ddd287d0d169a1`](https://github.com/scummvm/scummvm/commit/1d7b13c116674e354d385e9487ddd287d0d169a1) (correct hashes). The newest path commit, [`f0c7178c9b48f768941acd7039d352c470e5e82e`](https://github.com/scummvm/scummvm/commit/f0c7178c9b48f768941acd7039d352c470e5e82e) (2026-04-28), adds a different title and does not change Volcano.

## Detection entry (verbatim)

From `detection_tables.h` lines 1904–1932 at master commit `0ef7f60d6b6802433aca121d1a71e872ef9475b8`:

```cpp
	{ // The Magic School Bus Volcano Adventure (English, Windows)
	  // Published by Microsoft, 2001
		{
			"msb_volcano",
			MetaEngineDetection::GAME_NOT_IMPLEMENTED,
			{
				{ "Mtplay32.exe", 0, "ed776bfe63d17a7d57d9625c3efe5a0a", 1085952 },
				// { "Art.mfx", 0, "672cf2da2dd8233074746e1e657c2f62", 7297320 },
				// { "BOB.mfx", 0, "2a5666aeb650c93374bee1b4d13b84ed", 24617929 },
				// { "crewpass.mfx", 0, "409384a1e43a70bf480162573da07d67", 2794311 },
				// { "Ex1Erupt.mfx", 0, "e99be79f854965b34c16720278122f4e", 49765988 },
				// { "ex2Cmpr.mfx", 0, "a50865d73eb030f26f6df54341df8930", 19028980 },
				// { "LLava.mfx", 0, "05614efcb330c8f856980b2515007252", 5178433 },
				// { "Puzzle.mfx", 0, "d835730da23e09fb539c4a77293f7337", 13281112 },
				// { "SaveTown.mfx", 0, "10518372621f35dcd9559cfad68678f5", 5819650 },
				{ "SignInV.mfx", 0, "04d2f5d7182d7e91ff3e207a6d7e5cde", 2617580 },
				// { "SubRace.mfx", 0, "1c3415b492f7b7b6b6a3eebc8b09e37b", 7764830 },
				// { "Zone.mfx", 0, "80c23a93bddfa77454ba86d3ddf886f6", 31418461 },
				AD_LISTEND
			},
			Common::EN_ANY,
			Common::kPlatformWindows,
			ADGF_UNSUPPORTED,
			GUIO0()
		},
		GID_MSB_VOLCANO,
		0,
		MTBOOT_MSB_VOLCANO_WIN_EN,
	},
```

Only the two **uncommented** file records are active detection inputs. The ten `.mfx` records beginning with `//` (Art, BOB, crewpass, Ex1Erupt, ex2Cmpr, LLava, Puzzle, SaveTown, SubRace, and Zone) are disabled; their MD5s and sizes are preserved verbatim above but are not additional active detection requirements. The generic detector checks that all files in an entry are present and compares their MD5 and size (`engines/advancedDetector.cpp`, `detectGame`, at the same commit: <https://raw.githubusercontent.com/scummvm/scummvm/0ef7f60d6b6802433aca121d1a71e872ef9475b8/engines/advancedDetector.cpp>).

**The table MD5s are prefix hashes, not whole-file hashes.** `AdvancedMetaEngineDetectionBase` sets `_md5Bytes = 5000`, and `getFilePropertiesIntern` passes that value to `Common::computeStreamMD5AsString`; mTropolis's detection constructor (lines 117–126) does not override it: [detection.cpp](https://raw.githubusercontent.com/scummvm/scummvm/0ef7f60d6b6802433aca121d1a71e872ef9475b8/engines/mtropolis/detection.cpp). With this entry's head-MD5 defaults, detection hashes the first 5,000 bytes (or the whole file if shorter), while the recorded file size is the full size. See [advancedDetector.cpp](https://raw.githubusercontent.com/scummvm/scummvm/0ef7f60d6b6802433aca121d1a71e872ef9475b8/engines/advancedDetector.cpp) lines 553–566, 676–683, and 991–995, and [common/md5.cpp](https://raw.githubusercontent.com/scummvm/scummvm/0ef7f60d6b6802433aca121d1a71e872ef9475b8/common/md5.cpp) lines 246–296 at the same commit.

## Boot script

`boot.cpp` lines 1615–1619 at the same master commit contains:

```cpp
void BootScriptContext::bootMsbVolcanoWin() {
	addPlugIn(kPlugInStandard);
	addPlugIn(kPlugInKnowWonder);
	setMainSegmentFile("workspace/MSB/SignInV.mfx");
}
```

It is registered for `MTBOOT_MSB_VOLCANO_WIN_EN` at lines 2312–2316. The function selects the standard and KnowWonder plug-ins and the main segment `workspace/MSB/SignInV.mfx`; it does not clear or override the detection entry's `ADGF_UNSUPPORTED` flag. Source: <https://raw.githubusercontent.com/scummvm/scummvm/0ef7f60d6b6802433aca121d1a71e872ef9475b8/engines/mtropolis/boot.cpp>.

## Detection needs compared with the recorded disc

| Active detection file | Upstream MD5 / size | What the recorded ISO evidence says |
|---|---|---|
| `Mtplay32.exe` | `ed776bfe63d17a7d57d9625c3efe5a0a` / 1,085,952 bytes | It is **not a standalone file in the recorded 90-file ISO listing**. That listing's PE scan found only `INSTALL/SETUP.EXE` and `MSBVAUTO.EXE` as physical executables. `INSTALL/DATA1.HDR` names `Mtplay32.exe` as payload for `<TARGETDIR>\System\Player`; the recorded install steps say Setup lays it down there. It must be extracted or laid down by Setup (or an equivalent InstallShield extraction); it is not directly usable as a standalone ISO file. Its installed detector hash was not measured. |
| `SignInV.mfx` | `04d2f5d7182d7e91ff3e207a6d7e5cde` / 2,617,580 bytes | It **is present on the ISO as-is** as `MSB/SIGNINV.MFX`, and the recorded size matches exactly. The recorded **whole-file** MD5 is `0ffe99cefb4f3e7966d7049509618565`; that is not comparable to the upstream first-5000-byte detector MD5 `04d2f5d7182d7e91ff3e207a6d7e5cde`. The detector prefix hash was not measured, so neither a match nor a mismatch is established. |

The ISO evidence also names `MSBVolc.exe`, `Mtplay32.exe`, and `System\Player\mPlugins` in the Setup payload, but `MSBVolc.exe` and `mPlugins` are not active file records in this detection entry. Runtime boot still needs a real mTropolis player and the main segment; the boot path above is `workspace/MSB/SignInV.mfx`. No Setup-produced installed tree or first-5000-byte probe was available, so neither active file's detector MD5 is verified. The existing record remains C1 rather than a verified installed-game test.

Local evidence: `research/compatibility/msb-volcano.json`, especially its `install.steps`, evidence items 3, 5, 6, 7, and 8, and `knownIssues`. Evidence item 8 records a **whole-file** MD5 disagreement; that disagreement does not establish a ScummVM detection mismatch. This report leaves that JSON unchanged.

## What the app's pinned ScummVM build contains

`scripts/fetch-scummvm.mjs` pins third-party Emscripten artifacts from `https://scummvm.kuendig.io`; its comment and the local ADR identify the embedded version as **`ScummVM 2026.4.1git`**. It does not pin an upstream release tag or Git commit. The artifact list contains only **`data/plugins/libscumm.so`** as an engine plugin (16,040,735 bytes); `pluginsIndex()` builds the plugin index from that list. The current generated `public/vendor/scummvm/data/plugins/index.json` is exactly `{"libscumm.so":16040735}`. There is no mTropolis engine plugin artifact in the fetch list.

A read-only inspection of the existing `scummvm.wasm` adds an important distinction: it contains mTropolis **detection** code/data (including `msb_volcano`, `MTropolisMetaEngineDetection`, and `g_MTROPOLIS_DETECTION_type`; 14 exports whose names contain `MTropolis`/`mtropolis`), but the name/string tables and export filter found no runtime symbols/exports for `MTropolisEngine`, `MTropolisMetaEngine::createInstance`, `BootScriptContext`, `findWindowsPlayer`, or `findWindowsMainSegment`. Upstream `engines/mtropolis/module.mk` likewise separates `DETECT_OBJS` from the engine objects and conditionally builds a dynamic plug-in. So the core's detection table is present, but the pinned bundle does **not** contain a usable mTropolis runtime engine/plugin. ADR 0004 also records the core as GUI-only/no engines and the intended build as SCUMM-only.

Relevant local files: `scripts/fetch-scummvm.mjs` (especially lines 8–15, 66–75, and 148–154), `docs/adr/0004-scummvm.md`, and `public/vendor/scummvm/data/plugins/index.json`. Upstream build separation: <https://raw.githubusercontent.com/scummvm/scummvm/0ef7f60d6b6802433aca121d1a71e872ef9475b8/engines/mtropolis/module.mk> and <https://raw.githubusercontent.com/scummvm/scummvm/0ef7f60d6b6802433aca121d1a71e872ef9475b8/engines/mtropolis/metaengine.cpp>.

## What the app would need

A future playable route requires upstream to implement/support `msb_volcano` and remove the unsupported launch bar, then a newly built and pinned browser ScummVM with the mTropolis **runtime** plug-in (not just detection data), an mTropolis catalog recipe/launch target, and a verified Setup-produced tree whose active files match the detector's sizes and first-5000-byte MD5s, plus the player and `mPlugins` payload. The recorded ISO is not sufficient as-is: `Mtplay32.exe` is installer payload, and `SignInV.mfx`'s detector prefix hash is unverified (its recorded whole-file MD5 is not comparable). Until those conditions are met, this remains a blocker/research item rather than a playable card.
