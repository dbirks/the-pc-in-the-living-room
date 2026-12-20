# Puzzle Bobble 2X: hang after the patched CD check

STATUS: done — static analysis only. I did not boot Windows 95 or run the game.

Source analyzed: `~/retro-media/puzzle-bobble-2x/PUZBOB.EXE`
(2,500,608 bytes, SHA-1 `d770b4ef73bd34f7815135fae280cdabd9008560`).
The PE `.text` mapping used below is file offset `0x400 + (VMA - 0x401000)`.
All experimental executables are copies under `~/.cache/rl-work/pb2-cdcheck/`; the source was not modified.

## FILES

* `docs/research/pb2-hang.md` — this report.
* `~/.cache/rl-work/pb2-cdcheck/make-hang-experiments.py` — reproducible copy/patch generator.
* `~/.cache/rl-work/pb2-cdcheck/hang-experiments.json` — offsets, old/new bytes, and hashes.
* `~/.cache/rl-work/pb2-cdcheck/hang-experiment-disasm.txt` — before/after disassembly.
* `~/.cache/rl-work/pb2-cdcheck/resources.txt` — static PE resource listing.
* `~/.cache/rl-work/pb2-cdcheck/PUZBOB-exp-title-dsound-skip.EXE`
* `~/.cache/rl-work/pb2-cdcheck/PUZBOB-exp-cd-poll-skip.EXE`
* `~/.cache/rl-work/pb2-cdcheck/PUZBOB-exp-dsound-status-zero.EXE`

## Executive finding

There are **22 direct MCI call instructions**: three `mciSendStringA` calls and 19
`mciSendCommandA` calls. The `jmp` import thunks at `0x437a70` and `0x437a64` are not
additional call sites. No `play cdaudio from ...` or `status cdaudio mode` command string
exists. Playback and status use `mciSendCommandA` instead.

The MCI open does **not** receive a drive letter. It opens the default `cdaudio` device
with `lpstrDeviceType = "cdaudio"`; the earlier `GetLogicalDriveStringsA`/`pb2.wri` scan
is a separate existence check and does not configure MCI. An open failure returns zero and
shows `CD Open Error`; it does not retry the open forever.

The best match for the reported frozen Taito/CREDIT screen is a different audio wait:
the title/attract path at `0x42b007` waits for a DirectSound buffer to stop playing.
If `IDirectSoundBuffer::GetStatus` keeps reporting `DSBSTATUS_PLAYING`, that loop never
reaches its deadline check and does not pump keyboard input or window messages. A CD
track-completion wait is a second, less likely possibility on this particular guest.

## MCI CALLS

`dev` below means the DWORD at VMA `0x45dc18` (the current MCI device ID). `track` is
the 16-bit value obtained through the table at `0x4566c8`. `TMSF` is `MCI_FORMAT_TMSF`
(`0x0a`). Flags are shown with their values so the stack arguments can be checked directly.

| Call site, VMA / file offset | API and decoded arguments | Result / failure behavior |
|---|---|---|
| `0x405a2f` / `0x4e2f` | `mciSendCommandA(dev, STOP=0x808, WAIT=2, 0x45de28)` | Return ignored; cleanup in `0x405a07`. |
| `0x405a48` / `0x4e48` | `mciSendCommandA(dev, CLOSE=0x804, WAIT=2, 0x45de28)` | Return ignored; then `dev=0`. |
| `0x405abc` / `0x4ebc` | `mciSendCommandA(dev, STOP=0x808, WAIT=2, 0x45de28)` | Return ignored; pre-open cleanup when `dev==0`. |
| `0x405ad5` / `0x4ed5` | `mciSendCommandA(dev, CLOSE=0x804, WAIT=2, 0x45de28)` | Return ignored. |
| `0x405afc` / `0x4efc` | `mciSendCommandA(0, OPEN=0x803, MCI_OPEN_TYPE=0x2000, &MCI_OPEN_PARMS)`; `lpstrDeviceType="cdaudio"` at `0x454c14`; output ID at `[ebp-0x18]` | Checked. Nonzero calls `mciGetErrorStringA`, shows `CD Open Error`, and returns 0. No retry or close in this branch. |
| `0x405b6e` / `0x4f6e` | `mciSendCommandA(dev, SET=0x80d, MCI_SET_TIME_FORMAT=0x400, &MCI_SET_PARMS)`; `dwTimeFormat=TMSF(0x0a)` | Checked. Error shows `Time set Error`, closes at the next row, and returns 0. |
| `0x405bbd` / `0x4fbd` | `mciSendCommandA(dev, CLOSE=0x804, 0, NULL)` | Error cleanup; return ignored; `dev=0`. |
| `0x405bff` / `0x4fff` | `mciSendCommandA(dev, STATUS=0x814, MCI_STATUS_ITEM|MCI_TRACK=0x110, &MCI_STATUS_PARMS)`; `dwItem=MCI_STATUS_LENGTH(1)`, `dwTrack=track` | Checked. Error shows `Time length get Error`, closes, and returns 0. |
| `0x405c4f` / `0x504f` | `mciSendCommandA(dev, CLOSE=0x804, 0, NULL)` | Error cleanup; return ignored; `dev=0`. |
| `0x405d25` / `0x5125` | `mciSendCommandA(dev, PLAY=0x806, MCI_NOTIFY|MCI_FROM|MCI_TO=0x00d, &MCI_PLAY_PARMS)`; callback is the window at `0x45b02c`; assembly sets `dwFrom=track&0xff` and `dwTo=(track&0xff)|((length&0x00ffffff)<<8)` in TMSF form | Checked. Error shows `CD Play Error`, closes, and returns 0. PLAY is asynchronous; success returns 1 after pumping messages. |
| `0x405d74` / `0x5174` | `mciSendCommandA(dev, CLOSE=0x804, 0, NULL)` | Error cleanup; return ignored; `dev=0`. |
| `0x405db8` / `0x51b8` | `mciSendCommandA(dev, SET=0x80d, MCI_SET_TIME_FORMAT=0x400, &MCI_SET_PARMS)`; `dwTimeFormat=TMSF` | Checked in the time-get routine `0x405d96`. Error shows `Time set Error`, closes, and returns 0. |
| `0x405e03` / `0x5203` | `mciSendCommandA(dev, CLOSE=0x804, 0, NULL)` | Error cleanup; return ignored; `dev=0`. |
| `0x405e35` / `0x5235` | `mciSendCommandA(dev, STATUS=0x814, MCI_STATUS_ITEM=0x100, &MCI_STATUS_PARMS)`; `dwItem=MCI_STATUS_POSITION(2)` | Checked. Error shows `CD Get Time Error`, closes, and returns 0. Success returns `600 * (minute*60 + second)` from the TMSF result. |
| `0x405e80` / `0x5280` | `mciSendCommandA(dev, CLOSE=0x804, 0, NULL)` | Error cleanup; return ignored; `dev=0`. |
| `0x405eef` / `0x52ef` | `mciSendCommandA(dev, SET=0x80d, MCI_SET_TIME_FORMAT=0x400, &MCI_SET_PARMS)`; `dwTimeFormat=TMSF` | Checked in the track-get routine `0x405ecd`. Error shows `Time set Error`, closes, and returns 0. |
| `0x405f3a` / `0x533a` | `mciSendCommandA(dev, CLOSE=0x804, 0, NULL)` | Error cleanup; return ignored; `dev=0`. |
| `0x405f6c` / `0x536c` | `mciSendCommandA(dev, STATUS=0x814, MCI_STATUS_ITEM=0x100, &MCI_STATUS_PARMS)`; `dwItem=MCI_STATUS_POSITION(2)` | Checked. Error shows `CD Get Time Error`, closes, and returns 0. Success returns the low byte of the TMSF result, i.e. the current track number. |
| `0x405fb7` / `0x53b7` | `mciSendCommandA(dev, CLOSE=0x804, 0, NULL)` | Error cleanup; return ignored; `dev=0`. |
| `0x406080` / `0x5480` | `mciSendStringA("open cdaudio", returnBuffer, 0x3c=60, 0)` | Checked in `0x40606d`. On error it attempts `close cdaudio` and returns 0. |
| `0x4060ae` / `0x54ae` | `mciSendStringA("close cdaudio", NULL, 0, 0)` | Error cleanup in `0x40606d`; the routine then returns 0. |
| `0x4060c3` / `0x54c3` | `mciSendStringA("close cdaudio", NULL, 0, 0)` | Success cleanup in `0x40606d`; the routine returns 1. |

### What the MCI code does and does not wait for

* `0x405a5a` sets `0x45af2c=1` and saves the track before attempting the open. It does
  not contain an open-retry loop. The open-error path returns 0 directly. The later
  SET/STATUS/PLAY error paths close the device and return 0.
* `0x40606d` is only an open/close self-test. Its thunk `0x40114f` has no direct E8/E9
  caller in this image; I found no evidence that it is the loop causing this freeze.
* `0x405fd7` repeatedly calls the time getter `0x405d96` and waits until the computed
  time is at least its argument. `0x405ffa` repeatedly calls the track getter `0x405ecd`
  and waits while the current track equals its argument and `0x45af2c` is nonzero.
  Their thunks `0x4011e5` and `0x40130c` likewise have no direct E8/E9 callers in this
  image, so I would not claim those two routines execute without further evidence.
* The dispatcher used by the analyzed call sites is `0x40601c`. With argument zero it compares the saved
  track at `0x45be44` with the current track returned by `0x405ecd`; with nonzero argument
  it calls the DirectSound status helper. Its call sites are `0x403756` (argument 0),
  `0x41300a` (argument 0), `0x414425` (argument 0), and `0x42b012` (argument 1).
* There is no `MCI_STATUS_MODE` query (`dwItem=4`) and no open loop. The CD waits are
  track-number/time waits, not a wait for the string `mode playing`.

One subtlety: because `0x45af2c` is set before the open, a failed open can leave the
later track poll active with `dev=0`. The valid track-table entries are nonzero (the
first values are 2, 3, 4, 5, 11, 9, ...), while the failed track getter returns 0, so
that failure normally makes the equality test false. This makes a permanent CD wait
less likely after a simple no-CD open failure, but it is not a runtime proof.

## INPUT

### Keyboard is implemented

* `GetKeyboardState` (IAT `0x467a34`) is called at `0x415f01` with a 256-byte buffer at
  `0x462d40 + 256*player`. `0x41e4c0` tests bit `0x80` of the byte at the supplied index.
  These are **Windows virtual-key codes**, not DirectInput `DIK_` scan codes. There is no
  `GetAsyncKeyState` import and I did not find an explicit `WM_KEYDOWN` handler in the analyzed path.
* Default mode-0 assignments at `0x42a831`–`0x42a87c` are:
  * fire: Space (`0x20`)
  * left: Left arrow (`0x25`)
  * right: Right arrow (`0x27`)
  * up: Up arrow (`0x26`)
  * down: Down arrow (`0x28`)
* Enter (`0x0d`) is checked for start/confirm at `0x4160e5`. Escape (`0x1b`) and Pause
  (`0x13`) are checked at `0x415f49`–`0x415f57`. F1 is not a start key in this path.
* A DirectInput keyboard device is also created with `GUID_SysKeyboard` (the GUID at
  `0x451f40`) in `0x41c839`. Failure of that device setup makes startup fail; it is not
  an intentional joystick wait. Keyboard polling still depends on the game window having
  keyboard focus and on messages being pumped.

### Joystick/gamepad is not a single-player hard requirement

* `DirectInputCreateA` is called with versions `0x300` and `0x500` at `0x41cb61` and
  `0x41cbb3`. The `0x500` path enumerates device class 4 (game controls) through the
  DirectInput vtable at `0x41cbd2`, with callback `0x41c973`.
* If no joystick is found, the callback count remains zero and the device-present flags
  are cleared. There is no loop waiting for a joystick. The string
  `DirectInputCreate 5.0 FAILED - no joystick support` is only sent to
  `OutputDebugStringA` at `0x41cbe8`; that path continues and returns success.
* Thus the README's joystick wording is conditional on using multiple peripherals. It
  does not justify a single-player keyboard-only hang. DirectInput itself, and creation
  of the keyboard device, are still initialization requirements.

## LIKELY HANG

### Best match: title/attract DirectSound completion wait

The title routine is reached from startup through the call at `0x41dbc7` to thunk
`0x4011ef`, which jumps to `0x42ae70`. The relevant call chain is:

```
0x42ae70  title/attract routine
  0x42afb5 -> 0x401230 -> 0x41777f   draws CREDIT%2d / FREE PLAY
  0x42afc4 -> 0x4010cd -> 0x4243f0  requests sound argument 0x3b (SE58)
  0x42b007  wait loop
    0x42b012 -> 0x4012da(1) -> 0x40601c(nonzero)
      -> 0x4012ee -> 0x4115e8
      -> IDirectSoundBuffer::GetStatus (vtable +0x24)
  0x42b0d8 -> 0x40100f -> 0x40b8c0   next logo/intro routine
```

`0x4115e8` selects the last requested sound slot (argument `0x3b`, zero-based slot 58)
and returns `status & 1`; bit 0 is `DSBSTATUS_PLAYING`. The title loop has this exact
behavior:

* if the buffer is playing, it goes straight back to the loop and **does not check the
  deadline**;
* if it is not playing but the deadline has not passed, it retries;
* it exits only when it is not playing and the deadline has passed.

The deadline is `GetTickCount()/16 + 100` (about 1.6 seconds). There is no input update
or `PeekMessage` pump in this loop. A buffer that remains playing forever therefore
explains both the unchanged frame and why Enter, Space, arrows, and other keys do nothing.

The requested resource is present in the EXE as `WAVE/SE58/1041` (78,262 bytes). Its
RIFF data is mono 8-bit PCM at 22,050 Hz with a 78,217-byte data chunk, approximately
3.55 seconds. The title request passes Play flags `0`, not `DSBPLAY_LOOPING` (the Play
call is through vtable `+0x30` at `0x411b79`). A normal one-shot buffer should therefore
finish long before four minutes. DirectSound creation itself is checked during startup
at `0x411575`–`0x41157c`; reaching the logo does not prove that buffer playback works.

### Second possibility: CD track-completion loops

At the loop heads `0x412ffe` and `0x414419`, the game calls `0x4012da(0)` at `0x41300a` and `0x414425`. The zero-argument
path of `0x40601c` returns true while the saved CD track equals the current track from
`0x405ecd`; those loops have no timeout. If MCI reports the same track indefinitely,
they can also freeze. They do call the input update routine, unlike the title wait.
On the stated guest with no CD-ROM device, a failed open should make the getter return
zero and the nonzero saved track should make the comparison false, so I rank this below
the DirectSound title wait.

## EXPERIMENTS (ranked)

### 1. Least invasive: disable sound/CD options in the guest

The option reader at `0x42a3c0` reads DWORD values named `OPT_SOUND`, `OPT_MUSIC`,
`OPT_CDR`, `OPT_JOY1`, and `OPT_JOY2` through `RegQueryValueExA` at `0x42ac12`.
The reader opens **HKLM** `SOFTWARE\Gamebank\Puzzle Bobble 2\1.0` (note: no `X` in this
read path). The writer uses `SOFTWARE\Gamebank\Puzzle Bobble 2X\1.0`. Inspect the actual
Setup-created hive before editing; missing keys produce registry error message boxes.

Try `OPT_SOUND=0` first. At `0x4243fd`, zero skips the DirectSound request, so the title
poll has no playing buffer and can finish after its deadline. Also try `OPT_MUSIC=0`
(which makes `0x405a80` return before MCI open), `OPT_CDR=0` (checked at `0x416dad`),
and `OPT_JOY1=OPT_JOY2=0` (skips joystick polling at `0x415f07`–`0x415f17`).
Neither `OPT_MUSIC` nor `OPT_CDR` is consulted by the `0x41e19d` drive-type/marker scan;
they do not replace the already-required executable patch. I found no `.INI` reader or
`GetPrivateProfile*` import. `\puzzle2.dat` is read/written in the
Windows directory, but the option reads above go through the registry; do not assume
that editing that file will disable sound.

### 2. Targeted diagnostic copy: bypass only the title DirectSound wait

* Copy: `~/.cache/rl-work/pb2-cdcheck/PUZBOB-exp-title-dsound-skip.EXE`
* SHA-1: `540aa574d271293c123e8f512b182572671b69bf`
* File offset `0x2a41c` (VMA `0x42b01c`)
* Old bytes `75 17`: `jne 0x42b035`
* New bytes `eb 19`: `jmp 0x42b037`

Before/after:

```asm
; original                         ; patched copy
42b01a: test eax,eax               42b01a: test eax,eax
42b01c: jne  0x42b035              42b01c: jmp  0x42b037
```

This skips only the title wait and lands at the existing continuation at `0x42b037`.
If the picture advances, it directly incriminates that wait. It is a diagnostic bypass,
not a proper audio fix.

### 3. Diagnostic copy: disable only CD track polling

* Copy: `~/.cache/rl-work/pb2-cdcheck/PUZBOB-exp-cd-poll-skip.EXE`
* SHA-1: `ced3d7d6ea74a9fa131431602fc5c57312094a7e`
* File offset `0x542d` (VMA `0x40602d`)
* Old byte `74`: `je 0x406046`
* New byte `eb`: `jmp 0x406046` (the following displacement byte remains `0x17`)

Before/after:

```asm
; original                         ; patched copy
40602d: je   0x406046              40602d: jmp  0x406046
```

With argument zero, `0x40601c` now always takes its existing `xor eax,eax` return path.
This tests the CD track-completion loops without changing MCI open or playback. Try it
if experiment 2 does not advance the title.

### 4. Broader diagnostic copy: make DirectSound status read as stopped

* Copy: `~/.cache/rl-work/pb2-cdcheck/PUZBOB-exp-dsound-status-zero.EXE`
* SHA-1: `b67892dc00aec7f05a8606fcaff4fc5ddec070c1`
* File offset `0x109e8` (VMA `0x4115e8`)
* Old bytes `55 8b ec`: `push ebp; mov ebp,esp`
* New bytes `33 c0 c3`: `xor eax,eax; ret`

Before/after:

```asm
; original                         ; patched copy
4115e8: push ebp                   4115e8: xor eax,eax
4115e9: mov  ebp,esp               4115ea: ret
```

This affects every caller of the DirectSound status helper, so it is broader and less
useful for localization than experiment 2. It is supplied only as a diagnostic copy.

I did not recommend forcing the MCI open to report success: the open already has a
failure return path, and inventing a device ID would be unsafe. The full before/after
disassembly is in `~/.cache/rl-work/pb2-cdcheck/hang-experiment-disasm.txt`.

## CONFIDENCE

* **High:** the 22 MCI call sites and argument decoding, the absence of a drive-letter
  argument or open-retry loop, the keyboard/joystick call paths, the title call chain,
  and all patch bytes/disassembly. The copies were checked to differ from the original
  only at the stated offsets.
* **Medium:** the title DirectSound wait is the best explanation for the exact frozen
  CREDIT screen. The static control flow proves that a permanently playing buffer can
  hang it, but I did not observe `GetStatus` on DOSBox-X.
* **Lower:** the CD track-completion loops are a real alternative, but a simple failed
  open on the stated no-CD guest should make their equality test false. The three MCI
  wait/self-test routines with no direct callers were not claimed to execute.
* No runtime claim is made for any experiment. The orchestrator should run the copies
  one at a time, record whether the title advances, and capture any MCI/DirectSound
  error boxes.

## Verification and references

Checks run included `objdump -d -M intel` on the original and all three copies,
`python3 -m py_compile` on `make-hang-experiments.py`, and byte-for-byte assertions that
each copy differs only at its intended offset(s). The resource directory was parsed
statically to confirm `WAVE/SE58/1041` and its RIFF format. No disc download was made.

API references used for the constant and vtable decoding:

* https://learn.microsoft.com/en-us/windows/win32/multimedia/mci-commands
* https://learn.microsoft.com/en-us/windows/win32/multimedia/mci-open
* https://learn.microsoft.com/en-us/windows/win32/multimedia/mci-open-parms
* https://learn.microsoft.com/en-us/windows/win32/multimedia/mci-status-parms
* https://learn.microsoft.com/en-us/windows/win32/multimedia/mci-play-parms
* https://raw.githubusercontent.com/reactos/reactos/master/sdk/include/psdk/mmsystem.h
* https://raw.githubusercontent.com/wine-mirror/wine/master/include/dsound.h
* https://learn.microsoft.com/en-us/previous-versions/windows/desktop/mt708929(v=vs.85)
* https://learn.microsoft.com/en-us/previous-versions/windows/desktop/ee416845(v=vs.85)
