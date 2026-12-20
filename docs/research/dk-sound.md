Resolved 2026-12-19: see Resolution below.

# DK My Amazing Human Body — sound path and possible sound waits (static only)

STATUS: done — static analysis only
FILES: `docs/research/dk-sound.md`

## Scope and inputs

This was a static, code/text-only investigation. I did not boot Windows 95, run MAHB or SAMPLER, or claim that a sound plays. No game media, executable, DLL, registry hive, or other commercial payload was copied into the repository.

Primary input: `~/.cache/rl-work/ad-check/dk-c.img`, the app's prepared C: image. The installed file analyzed was:

```
Program Files/DK Multimedia/My Amazing Human Body/MAHB.EXE
  2,382,848 bytes
  SHA-256 da8354debc4dcdeef9162f874f3223b6191a8ed19676d2dc485af324c3b3cd09
```

For comparison, the earlier spike copy at `~/.cache/rl-work/win95-hdd/exe/DKCODE/MAHB.EXE` has SHA-256 `4b30c347f43c879851108d0960e58965cae4bbdf7f0148896b0aa482cfadbd06`. `cmp -l` found exactly nine differing bytes, the already-documented CD-check patch. The original DKMMMAHB ISO was deleted; the D: payload was not available for a second direct comparison.

I extracted the installed executable, DK DLLs/players, and the Windows multimedia files they load into `~/.cache/rl-work/dk-sound-static/`. Scripts and disassembly outputs stayed outside the repository. Temporary extracted binaries and disassembly outputs were removed after validation; the small parser scripts remain there. The PE import tables below were parsed directly from the PE import descriptors and thunk arrays, not from `pefile`.

## SOUND PATH

MAHB has three relevant sound routes:

1. **Direct WINMM `waveOut*` calls.** MAHB imports `waveOutOpen`, `waveOutClose`, `waveOutReset`, `waveOutPrepareHeader`, `waveOutUnprepareHeader`, `waveOutWrite`, `waveOutPause`, `waveOutRestart`, `waveOutSetVolume`, `waveOutGetVolume`, plus `timeGetTime` and MMIO functions. It does **not** import `waveOutGetPosition`, `mciSendString*`, `mciSendCommand*`, `sndPlaySound*`, or `PlaySound*` directly.
2. **Dynamically loaded DirectSound.** MAHB loads `dsound.DLL` and resolves `DirectSoundCreate`; it creates a DirectSound object and sound buffers, and calls buffer `Play` with both one-shot and looping flags. There is a `GetStatus` wrapper, but I did not find a PB2-style unbounded `GetStatus` loop in MAHB.
3. **Dynamically loaded ACM and QuickTime.** MAHB loads `MSACM32.DLL` and uses `acmStreamOpen`, `acmStreamPrepareHeader`, `acmStreamConvert`, and `acmStreamUnprepareHeader`. It also loads `QTIM32.DLL` and `CMGR32.DLL` for QuickTime. The accompanying SAMPLER player uses WINMM `waveOut*` and MCI; QTIM32/QTWMCI32/MCIQTZ32 provide the QuickTime/MCI side.

The strongest concrete unbounded wait I found is **an ACM `ACMSTREAMHEADER_STATUSF_DONE` spin at MAHB VMA `0x494876`**. It is a real `jmp 0x494876` with no timeout, sleep, or message pump. It is reached when `acmStreamConvert` returns zero but the header's DONE bit (`0x00010000`) is still clear. This is a sound wait, but I did not prove that it is the instruction responsible for the observed name-prompt hang.

There is also a concrete name-related sound lead: the `SetDressUpName` action's activation method at `0x416b20` can play the resource named `WIMB76cn`, whose MNT record is `WIMB76CN.WAV` (ADPCM). The exact OK-button binding remains unproven; see the name-prompt section below.

## MAHB imports (complete)

The custom PE reader found **315 imported functions in nine DLLs**. The complete DLL → function list is:

```text
KERNEL32.dll (99)
  GlobalHandle, GlobalUnlock, GlobalLock, GlobalAlloc, WinExec, GetTempPathA,
  GetProcAddress, LoadLibraryA, FreeLibrary, GetDateFormatA, GetSystemTime,
  FreeResource, LockResource, OutputDebugStringA, MultiByteToWideChar,
  GetFileTime, GlobalReAlloc, GlobalFlags, GlobalSize, EnterCriticalSection,
  LeaveCriticalSection, DeleteCriticalSection, InitializeCriticalSection,
  FindNextFileA, GetDriveTypeA, GetVolumeInformationA, GlobalMemoryStatus,
  DeleteFileA, FlushFileBuffers, SetEndOfFile, WriteFile, ReadFile,
  SetFilePointer, GetFileSize, SetErrorMode, CreateFileA, GetVersionExA,
  lstrlenA, GetModuleHandleA, GetProfileStringA, GetPrivateProfileIntA,
  GetPrivateProfileStringA, WritePrivateProfileStringA, DebugBreak,
  FindFirstFileA, FileTimeToSystemTime, FindClose, MulDiv, GetModuleFileNameA,
  GetTickCount, SizeofResource, CreateSemaphoreA, GetLastError, SetHandleCount,
  CloseHandle, FindResourceA, LoadResource, GetVersion, GetLocalTime,
  GetTimeZoneInformation, GetStartupInfoA, TerminateProcess, GetCurrentProcess,
  HeapAlloc, HeapFree, GetCommandLineA, ExitProcess, GetStdHandle, GetFileType,
  HeapReAlloc, HeapSize, WideCharToMultiByte, LCMapStringA, LCMapStringW,
  UnhandledExceptionFilter, FreeEnvironmentStringsA, FreeEnvironmentStringsW,
  GetEnvironmentStrings, GetEnvironmentStringsW, GetCPInfo, GetACP, GetOEMCP,
  HeapDestroy, HeapCreate, GlobalFree, VirtualFree, RtlUnwind,
  SetUnhandledExceptionFilter, SetStdHandle, IsBadWritePtr, RaiseException,
  IsBadCodePtr, GetStringTypeA, GetStringTypeW, VirtualAlloc, CompareStringA,
  CompareStringW, SetEnvironmentVariableA, IsBadReadPtr

USER32.dll (112)
  CreateCaret, SetCaretPos, HideCaret, UnionRect, SetDlgItemTextA,
  IsDialogMessageA, DestroyCaret, ShowCaret, IntersectRect, GetClassLongA,
  SetClassLongA, GetFocus, CreateDialogParamA, SendDlgItemMessageA, SetCapture,
  IsWindow, GetUpdateRect, BeginPaint, IsRectEmpty, EndPaint, wsprintfA,
  GetClientRect, ScrollDC, FillRect, GetCursorPos, WindowFromPoint, KillTimer,
  SetTimer, ReleaseCapture, DestroyWindow, SystemParametersInfoA, LoadStringA,
  SetRect, GetParent, RegisterClipboardFormatA, CallWindowProcA,
  SetForegroundWindow, PostQuitMessage, ValidateRect, CreateWindowExA,
  ShowWindow, UpdateWindow, GetSystemMetrics, SetFocus, GetWindowLongA,
  DefWindowProcA, MoveWindow, GetWindowPlacement, SetWindowLongA,
  UnregisterClassA, LoadIconA, RegisterClassA, GetMessageA, ClientToScreen,
  ScreenToClient, PostMessageA, FrameRect, EndDialog, GetSysColor,
  SetWindowTextA, GetDlgItem, GetDesktopWindow, GetWindowRect, SetWindowPos,
  SetActiveWindow, GetActiveWindow, DialogBoxParamA, OpenClipboard,
  EmptyClipboard, SetClipboardData, CloseClipboard, GetKeyState, MessageBoxA,
  InvalidateRect, GetDC, ReleaseDC, PeekMessageA, GetDlgItemTextA,
  SendMessageA, DrawIcon, IsDlgButtonChecked, GetDlgCtrlID, ShowScrollBar,
  CheckDlgButton, DialogBoxIndirectParamA, TrackPopupMenu, CreatePopupMenu,
  CreateMenu, GetSystemMenu, CheckMenuItem, SetMenu, DeleteMenu,
  EnableMenuItem, DrawMenuBar, AppendMenuA, DestroyMenu,
  GetWindowThreadProcessId, GetMessageTime, EnableWindow, IsWindowEnabled,
  CopyRect, SetCursor, InvertRect, TranslateMessage, DispatchMessageA,
  LoadCursorA, FindWindowA, DestroyCursor, IsIconic, InflateRect, OffsetRect,
  EnableScrollBar

GDI32.dll (64)
  GetCurrentPositionEx, MoveToEx, SetBkColor, SetTextColor, SetBkMode,
  CreateFontIndirectA, SelectObject, GetObjectA, RealizePalette, SelectPalette,
  GetPaletteEntries, GetSystemPaletteEntries, SetPaletteEntries, GetDeviceCaps,
  DeleteObject, CreateSolidBrush, LineTo, CreatePalette, GetDIBits,
  CreateDIBSection, AnimatePalette, DeleteDC, BitBlt, CreateCompatibleBitmap,
  CreateCompatibleDC, GdiFlush, GetDIBColorTable, SetDIBColorTable,
  SelectClipRgn, CreateRectRgn, OffsetWindowOrgEx, GetWindowOrgEx,
  CreatePatternBrush, GetStockObject, CreateBitmap, GetNearestColor,
  Rectangle, CreatePen, AbortDoc, StartPage, Escape, SetStretchBltMode,
  StretchDIBits, SetDIBitsToDevice, CreateDCA, StartDocA, SetAbortProc,
  EndPage, EndDoc, GetTextExtentPoint32A, TextOutA, GetTextMetricsA,
  CombineRgn, GetClipBox, SetRectRgn, GetRgnBox, Polygon, StretchBlt,
  GetNearestPaletteIndex, ExtTextOutA, GetGlyphOutlineA, SetTextAlign,
  SetROP2, Ellipse

comdlg32.dll (4)
  PrintDlgA, GetFileTitleA, CommDlgExtendedError, GetOpenFileNameA

ADVAPI32.dll (7)
  RegFlushKey, RegDeleteValueA, RegCreateKeyExA, RegOpenKeyExA, RegCloseKey,
  RegSetValueExA, RegQueryValueExA

SHELL32.dll (2)
  FindExecutableA, ShellExecuteA

WINMM.dll (19)
  waveOutWrite, waveOutPrepareHeader, waveOutGetVolume, timeGetTime,
  mmioRead, mmioSeek, mmioDescend, mmioAscend, mmioSetBuffer,
  mmioInstallIOProcA, mmioClose, waveOutUnprepareHeader, waveOutSetVolume,
  waveOutRestart, waveOutPause, mmioOpenA, waveOutReset, waveOutClose,
  waveOutOpen

WING32.dll (7)
  WinGRecommendDIBFormat, WinGCreateBitmap, WinGGetDIBPointer, WinGBitBlt,
  WinGSetDIBColorTable, WinGGetDIBColorTable, WinGCreateDC

COMCTL32.dll (1)
  PropertySheetA
```

### Dynamically loaded DLLs and functions

These are not additional static imports; they are explicit `LoadLibraryA`/`GetProcAddress` paths visible in the disassembly and strings.

| DLL/string | Load/resolve sites | Functions used |
| --- | --- | --- |
| `dsound.DLL` at VMA `0x50f0f4`; `DirectSoundCreate` at `0x50f0e0` | `LoadLibraryA` at `0x489d26`; `GetProcAddress` at `0x489d3b` | `DirectSoundCreate`, called at `0x489dd0` |
| `MSACM32.DLL` at `0x50f210` | `LoadLibraryA` at `0x49427c`; resolutions at `0x4942a8`, `0x4942bb`, `0x4942ce`, `0x4942e0`, `0x4942f3` | `acmStreamOpen` (`0x519d84`), `acmStreamClose` (`0x519d88`), `acmStreamPrepareHeader` (`0x519d8c`), `acmStreamUnprepareHeader` (`0x519d90`), `acmStreamConvert` (`0x519d94`) |
| `QTIM32.DLL` at `0x5118d8`; `_EntryPoint` at `0x5118cc` | `LoadLibraryA` at `0x4c30fe`; `GetProcAddress` at `0x4c3113` | QuickTime entry point |
| `CMGR32.DLL` at `0x5118f4`; `_CMgrInitialize` at `0x5118e4`; `_CMgrTerminate` at `0x511934` | `LoadLibraryA` at `0x4c3173`; resolutions at `0x4c3190` and `0x4c33a6` | QuickTime manager initialization/termination |
| `version.dll` at `0x511900` | `LoadLibraryA` at `0x4c3227`; resolutions at `0x4c3243`, `0x4c324d`, `0x4c3257` | `GetFileVersionInfoSizeA`, `GetFileVersionInfoA`, `VerQueryValueA` |
| `LAUNCH32.DLL` at `0x50d020` | `LoadLibraryA` at `0x420d58`; resolutions at `0x420d7d`, `0x420d88`, `0x420d95` | `AOLIsInstalledAndRegistered` and two launch helpers |

### `sndPlaySound` and MCI boundary

Searches of MAHB's ASCII/UTF-16 strings and disassembly found no `sndPlaySound`, `PlaySound`, or `mciSend*` call path. `PlayWaveChannel` is a DK action-registration string, not the WINMM `sndPlaySound` API. WINMM itself exports `PlaySound`, `PlaySoundA/W`, `sndPlaySoundA/W`, `mciSendCommandA/W`, and `mciSendStringA/W`; MAHB does not import those entry points directly. SAMPLER's NE imports do include MCI `mciSendCommand`, `mciSendString`, and `mciGetErrorString`, while 16-bit MMSYSTEM exports `SNDPLAYSOUND` and `PLAYSOUND`; that is an adjacent-player path, not evidence that MAHB calls it.

## Sound paths in detail

### Direct WINMM waveOut

The direct waveOut call sites include:

| VMA | API |
| --- | --- |
| `0x488e6b` | `waveOutOpen` |
| `0x489050`, `0x4891fc` | `waveOutReset` |
| `0x489061`, `0x48a93f` | `waveOutClose` |
| `0x489124` | `waveOutPrepareHeader` |
| `0x489140` | `waveOutWrite` |
| `0x4892c4` | `waveOutPause` |
| `0x489314` | `waveOutRestart` |
| `0x4897c5` | `waveOutSetVolume` |
| `0x4899fd`, `0x489c78` | `waveOutUnprepareHeader` |
| `0x48a668` | `waveOutGetVolume` |

The backend selector is the global at `0x519cd0`, read by `0x48a6f0`. The loader at `0x489ca0` tries DirectSound and clears that selector if DirectSound cannot be loaded/resolved; the waveOut path is the fallback.

### DirectSound

`0x489ca0` checks the Windows version, loads `dsound.DLL`, and resolves `DirectSoundCreate`. `0x489d90` creates the DirectSound object. `0x488f3f` calls the DirectSound object's `CreateSoundBuffer` vtable slot (`+0x0c`). Buffer play calls are visible at:

- `0x4891a8`: `IDirectSoundBuffer::Play`, flags `0` (one-shot);
- `0x489334`: `IDirectSoundBuffer::Play`, flags `1` (`DSBPLAY_LOOPING`).

There is a tail-call wrapper at `0x487c9d` to buffer vtable `+0x24` (`GetStatus`), with a direct caller at `0x444904`. I did **not** find a loop around that wrapper that waits forever for `DSBSTATUS_PLAYING` to clear. This is different from the Puzzle Bobble 2X status loop documented in `pb2-hang.md`.

### ACM conversion and the unbounded DONE wait

The ACM loader is at `0x494210`–`0x494330`. The significant call sequence in the conversion routine is:

```text
0x494835  call acmStreamPrepareHeader
0x49485a  call acmStreamConvert
0x49486c  test DWORD PTR [esp+0x20],0x10000
0x494874  jne  0x494878
0x494876  jmp  0x494876       ; no exit, timeout, sleep, or message pump
0x494890  call acmStreamUnprepareHeader
```

At `0x494876`, `[esp+0x20]` is the `fdwStatus` member of the `ACMSTREAMHEADER` at `esp+0x1c`; `0x00010000` is `ACMSTREAMHEADER_STATUSF_DONE`. The preceding conversion call returns zero in the branch that reaches this test. If DONE never becomes set, this routine spins forever.

The stream is opened at `0x4946e8` with `fdwOpen=4` (`ACM_STREAMOPENF_NONREALTIME`, not `ACM_STREAMOPENF_ASYNC`). The installed MSACM32 DLL's own successful synchronous conversion path sets DONE at `0x7db58148`; its asynchronous event wait is at `0x7db5810c` (`WaitForSingleObject(..., INFINITE)`). Thus the stock DLL should not normally leave this particular wait set. The loop is nevertheless a precise place to investigate if an ACM driver or the emulator reports success without setting DONE.

### QuickTime and MCI

MAHB's QuickTime loader is at `0x4c30f0` (QTIM32) and `0x4c3160` (CMGR32). QTIM32 imports `waveOutGetPosition`, `waveOutGetNumDevs`, `waveOutGetDevCapsA`, `waveOutOpen`, `waveOutClose`, `waveOutPrepareHeader`, `waveOutUnprepareHeader`, `waveOutWrite`, `waveOutPause`, `waveOutRestart`, `waveOutReset`, `waveOutGetVolume`, `waveOutSetVolume`, MIDI output functions, `timeGetTime`, and MMIO functions. It does not import DirectSound.

`QTWMCI32.DLL` imports QTIM32 ordinals and WINMM MCI driver functions. `MCIQTZ32.DLL` imports `Quartz.dll`, `MSVCRT40.dll`, WINMM MCI driver functions, and `ole32.dll`. `MSVIDEO.DLL` contains literal MCI strings including `status mode`, `status position`, `play`, and `stop`, but I found no MAHB `LoadLibrary` reference proving that MSVIDEO is on MAHB's direct path.

### SAMPLER and the other DK players

The installed folder also contains `DKRES32.DLL`, `UNINST.DLL`, and `SAMPLER/SAMPLER.EXE`.

- `DKRES32.DLL` is PE32 and imports only KERNEL32 functions; it has no sound imports.
- `UNINST.DLL` is PE32 and imports KERNEL32, USER32, GDI32, and ADVAPI32 functions; it has no sound imports.
- `SAMPLER.EXE` is a **16-bit NE** player, not PE32. Its module-reference table names KERNEL, GDI, USER, WIN87EM, COMMDLG, MMSYSTEM, TOOLHELP, and WING. Through MMSYSTEM it imports:
  - `waveOutOpen` (404), `waveOutClose` (405), `waveOutReset` (411), `waveOutGetDevCaps` (402), `waveOutPrepareHeader` (406), `waveOutUnprepareHeader` (407), `waveOutWrite` (408), `waveOutPause` (409), `waveOutRestart` (410), `waveOutGetVolume` (415), `waveOutSetVolume` (416), and `waveInOpen` (504);
  - `mciSendCommand` (701), `mciSendString` (702), and `mciGetErrorString` (706);
  - `timeGetTime` (607), and MMIO open/close/read/seek/descend/ascend (1210–1224).
  SAMPLER does **not** import `waveOutGetPosition`.
- `MMSYSTEM.DLL` is the 16-bit Windows multimedia system DLL. It exports `SNDPLAYSOUND` (2), `PLAYSOUND` (3), the waveOut/waveIn functions, MCI functions, and MMIO functions.
- `MSACM32.DLL` is PE32 and exports the ACM stream functions used above. It imports `waveOutOpen`, `waveOutGetNumDevs`, and `waveOutGetDevCapsA`, among other Windows APIs.

## Name prompt and `MAHBUser.dat`

The string `MAHBUser.dat` is at file offset `0x10b1b8`, VMA `0x50d1b8`. Its only direct code reference I found is:

```text
0x42f379  push 0x50d1b8
0x42f37e  call 0x410b00
```

The routine at `0x42f360` then returns `1`. It is the vtable entry at `0x4ec098` (`0x4ec078 + 0x20`). The file-wrapper chain is:

```text
0x42f37e -> 0x410b00 -> 0x410860 -> 0x4715fb -> 0x471680 (CreateFileA)
```

`0x471680` calls the imported `CreateFileA` at IAT `0x51c7a4`. There is no sound or movie call in `0x42f360` itself. I did not recover a reliable caller showing what happens after the dialog's OK button, so I do not claim that a particular sound or movie is played at that point.

Nearby strings include `POINTER`, `PENCIL`, `none`, `slideright`, `unslideright`, `zoom`, `E:\Penge\Bad\Proddata.cpp`, `17:35:01`, `Plaque`, `WIMBSCAL`, and later action names `AddUser`, `LoginList`, `DeleteUserList`, `OpenLoginStuff`, `OpenGetPassword`, `Password`, `SavePassword`, `ChangeIfRightPassword`, `DeleteAllUsers`, and `DeleteSpecifiedUser`. The action-name references at `0x411a88`, `0x4122b8`, `0x412688`, `0x412ae8`, `0x412f68`, `0x413170`, `0x4133b8`, `0x413602`, `0x413878`, `0x413b0e`, `0x413da8`, and `0x413fa8` are registration references, not proof of the OK transition.

I found no plain ASCII or UTF-16 prompt sentence in MAHB's strings. The UI appears to be custom/page-driven rather than a simple dialog string table.

`MAHB.MNT` is an OLE compound file with 3,924 128-byte LINK records. Relevant records are:

| Record | Declared length | What the available record says |
| --- | ---: | --- |
| `MAHBUSER.DAT` | 0 | Empty user-data link |
| `CLICK.WAV` | 742 | RIFF/WAVE, PCM format 1, mono, 22,050 Hz, 8-bit, 697 data bytes |
| `ROLLOVER.WAV` | 1,966 | RIFF/WAVE, format 2 (ADPCM), mono, 22,050 Hz, 4-bit, 1,876 data bytes |

Many other `*NA.WAV` records are also format 2, 4-bit, 22,050 Hz mono. The C: LINK records contain only the first 112 bytes of each linked payload; I did not recover complete linked media from the available C: image. Therefore the presence of `CLICK.WAV` is evidence of a click asset, not proof that it is the sound played after OK.

### Name-related action and post-OK sound lead

The best name-related code lead is the action explicitly named `SetDressUpName`, not just the `MAHBUser.dat` file wrapper:

- `0x431bd8` pushes the string `SetDressUpName` (`0x50d44c`) and registers the action with factories `0x416910` and `0x416970`.
- The constructor at `0x4169e0` sets vtable `0x4e94f8`; its `+0x40` entry is `0x416b20`. The corresponding slot in the OpenPage action's vtable contains the `DKCOpenPageAction::Activate` error path, so this is the action-activation slot.
- In `0x416b20`, the branch taken when `0x42c9d0` returns zero (`0x416b88` is not taken) constructs a sound object at `0x416b8e`, calls `0x4878f0` at `0x416bae` with `0xa` and global `0x515a70`, then calls `0x487be0` at `0x416bb7` and `0x487990` at `0x416bcb`.
- Startup/registration code at `0x4168e0` pushes literal `WIMB76cn` (`0x50cf40`) and initializes global `0x515a70` through `0x44eae4`. The MNT package has a case-insensitive matching `WIMB76CN.WAV` record: declared length 49,697 bytes, ADPCM format 2, mono, 22,050 Hz, 4-bit, with 49,607 data bytes.
- `0x487be0` calls `0x452fbb` at `0x487c36`. That routine searches the global channel list at `0x5186c0`; it is a lookup/iteration path, not a DirectSound `GetStatus` wait. The ADPCM asset makes the ACM conversion route at `0x494740`/`0x494876` a plausible downstream path, but I did not prove that this specific resource load reaches it.

I did not recover the page/hotspot data that binds the dialog's OK button to `SetDressUpName`. Thus this is a strong candidate for the post-OK sound path, not a proven OK transition. The `MAHBUser.dat` chain above remains the confirmed file-access portion.

## WAIT LOOPS FOUND (addresses)

| Location | What the code does | Assessment |
| --- | --- | --- |
| **MAHB `0x494876`** | Unconditional self-jump while `ACMSTREAMHEADER.fdwStatus & 0x10000` is clear after `acmStreamConvert` returns zero | **Unbounded ACM DONE wait; strongest sound-wait candidate.** No timeout or message pump. Exact reachability in the name-prompt path is unproven. |
| **MAHB `0x452fe1`–`0x453055`** | Iterates the global channel list at `0x5186c0`, calling virtual `+0x50`, comparing names, then `0x47271f`/`0x45b585`; exits on a null iterator or a match | On the `0x487be0` play path, but a list-search loop rather than a sound-status wait. It could stall if iteration/matching fails; no timeout is present. |
| **QTIM32 `0x3d11ee9e`** | Loops while `[esi+0xbc]` is nonzero, calling `0x3d11eec0`; each iteration calls `0x3d120840` and `0x3d11f300`, then advances the queue at `0x3d11efc1` | Can spin if the media queue never drains. It is queue processing, not a direct `GetStatus` wait. |
| **QTIM32 `0x3d12075b`** | Calls the `timeGetTime` thunk `0x3d125caa`; the `waveOutGetPosition` thunk `0x3d125d3a` is called at `0x3d120774`. The inner retry is bounded by 2 ms and the outer elapsed-time check by 100 ms | Has deadlines; not an unbounded wait under a working clock. |
| **MAHB `0x4891c0` / `0x48922f`** | Repeated `PeekMessageA` calls with message filters `0x3bb`/`0x3bd` | Message pumping, not a sound-status wait. |
| **MAHB `0x4870ea`** | `timeGetTime` animation wait; the baseline is advanced by `0x32` per outer iteration | Time-based animation, not a sound wait. |
| **MSACM32 `0x7db5810c`** | `WaitForSingleObject(..., INFINITE)` followed by `ResetEvent` | Only on the asynchronous callback-event path (`fdwOpen & 2`). MAHB currently passes `4` (NONREALTIME), so this is not the current path. |
| **MAHB `0x485f89`** | Unconditional self-jump after general error handling | Not attributed to sound. |
| **SAMPLER segment 8 `0xb79a`** | Unconditional self-jump after a far call/error path | Not attributed to sound. |

I found no MAHB `mciSendString("status ... mode")` call or direct MCI import. I also found no `waveOutGetPosition` import in MAHB or SAMPLER. The only direct `waveOutGetPosition` thunk call sites I found in QTIM32 are at `0x3d120774` and `0x3d12088c`; they are not, by themselves, evidence of an infinite wait.

## SWITCHES

### No DK-specific mute switch found

I did not find a persisted `NoSound`, `Sound=`, `Narration=`, `NoNarration`, `WaveOut=`, or `Mute` switch in MAHB, SAMPLER, or the available DK INI files. MAHB does contain the action names `DisableAutoNarration` and `SetAutoNarrationControl`, but those are runtime action registrations, not evidence of an INI/registry mute setting.

Accordingly, I cannot justify a `.reg` mute or force-path snippet: the available registry evidence is Windows multimedia/driver configuration, not a DK sound switch. The experiments below use the documented INI/WININIT and DOSBox controls instead.

The installed `README.WRI` is important context rather than a mute-switch discovery. Section 3.3 says that My Amazing Human Body **requires a sound card**, because all animations are synchronized frame-by-frame with their soundtrack, and says the product will not run without one. Section 6.2 says missing or disabled ADPCM decompression software can produce an error and terminate the title. Thus removing the emulated sound device is a useful negative test, but a failure to reach the name prompt would not by itself prove a post-OK sound wait.

`Testing.ini` and `\mmapp.ini` are named in MAHB strings, but no active `Testing.ini`, `mmapp.ini`, `MAHBUser.dat`, or DK login/profile file was present in the C: inventory. `SAMPLER.INI` contains only:

```ini
[Directory]
Data=D:\Sampler
```

### INI evidence

- `WINDOWS/QTW.INI` currently has:

  ```ini
  [Video]
  Optimize=Driver

  [QTWComplete]

  [Sound 32]
  DisableAutoRateAdjust=1
  ```

  This is QuickTime rate-adjustment configuration, not a DK mute switch.

- `WINDOWS/WAVEMIX.INI` has `WaveBlockLen=688`, `WaveBlocks=5`, and `Remix=1`.
- `WINDOWS/SYSTEM.INI` maps `cdaudio=mcicda.drv`, `waveaudio=mciwave.drv`, `avivideo=mciavi.drv`, and `MPEGVideo=mciqtz.drv`. Its existing `[drivers32]` section already contains:

  ```ini
  MSACM.imaadpcm=imaadp32.acm
  MSACM.msadpcm=msadp32.acm
  ```

- `WINDOWS/WIN.INI` maps `wav=waveaudio`, `mov`/`qt` to `MPEGVideo`, and includes `QTWVideo=0x0001` under `[MCICompatibility]`.
- `WINDOWS/WININIT.INI` already contains the pending DirectSound replacement entries:

  ```ini
  C:\WINDOWS\SYSTEM\dsound.vxd=C:\WINDOWS\SYSTEM\ACE164.TMP
  C:\WINDOWS\SYSTEM\dsound.dll=C:\WINDOWS\SYSTEM\ACE165.TMP
  ```

  In WININIT syntax the left side is the destination and the right side is the source. The C: image has an 86,016-byte `DSOUND.DLL` and a 114,176-byte `ACE165.TMP`; the latter matches the spike's final 114,176-byte `DSOUND.DLL`. Microsoft's Q140570 documentation says to append additional entries rather than remove other applications' entries. This pending DirectX work is therefore already present; it should not be mistaken for a missing sound switch.

### Registry evidence

Targeted CREG inspection found these ACM codec entries and values:

```text
msacm.msadpcm
  Description = ADPCM CODEC
  Driver      = msadp32.acm

msacm.imaadpcm
  Description = IMA ADPCM CODEC
  Driver      = imaadp32.acm
```

The corresponding files are present at `WINDOWS/SYSTEM/MSADP32.ACM` and `WINDOWS/SYSTEM/IMAADP32.ACM`. Other codec entries name `MSGSM32.ACM`, `MSG711.ACM`, `TSSOFT32.ACM`, and `MSNAUDIO.ACM`.

`USER.DAT` also contains a `Sound Mapper` key with `Playback=SB16 Wave Out [220]` and `Record=SB16 Wave In [220]`, and a `DriverList` string containing `msmpu401.drv<0002>:Active`, `sbfm.drv<0000>:Active`, and `sb16snd.drv<0000>:Disabled`. `No Sounds` is a sound-scheme name, not a DK mute switch. These are Windows multimedia settings, not proof of a DK-specific sound-off option.

## NEXT EXPERIMENTS

These are diagnostic changes for the orchestrator to evaluate, not changes I made. Use a fresh prepared C: for each experiment. Keep the existing DirectX `WININIT.INI` entries intact; Q140570 specifically recommends appending entries rather than deleting other applications' lines.

1. **Mute only the host while retaining the emulated SB16.** In `win95DosboxConf`, keep the existing `[sblaster]` device and change only:

   ```ini
   [mixer]
   nosound=true
   rate=22050
   blocksize=1024
   prebuffer=20
   ```

   Leave `[sblaster]` as `sbtype=sb16vibra`, `irq=5`, `dma=1`, `hdma=5`, `sbbase=220`. This tests whether host audio output is involved without triggering the README's no-sound-card startup failure. If the post-OK hang remains, host muting alone is not the fix.

2. **Remove the emulated sound device as a stronger negative test.** Use this `[sblaster]` block instead of the current one:

   ```ini
   [sblaster]
   sbtype=none
   irq=5
   dma=1
   hdma=5
   sbbase=220
   ```

   Optionally also set `[mixer] nosound=true`. The README says the title requires a sound card, so an early exit or failure to reach the prompt is expected and is not a successful hang fix. If the title reaches the same post-OK stall with the device present but host audio muted, remove the device only as a second discriminator.

3. **Force DirectSound loading to fail and select the waveOut fallback.** Append this deletion entry at the end of the existing `[rename]` section in `WINDOWS/WININIT.INI`, after all the pending DirectX replacements:

   ```ini
   NUL=C:\WINDOWS\SYSTEM\dsound.dll
   ```

   Q140570 defines `Destination=Source` and uses `NUL` as the destination to delete the source. Appending it after the pending replacement is intended to leave no active `dsound.dll`, making the `LoadLibraryA("dsound.DLL")` at `0x489d26` fail. Use a disposable prepared C: and verify the resulting file state; this is a diagnostic, not a DK setting. Do not use `WritePrivateProfileString` to add a `NUL` entry.

4. **Disable the ADPCM codecs to test the ACM path.** Append these deletions at the end of `WINDOWS/WININIT.INI`'s `[rename]` section:

   ```ini
   NUL=C:\WINDOWS\SYSTEM\msadp32.acm
   NUL=C:\WINDOWS\SYSTEM\imaadp32.acm
   ```

   This is a more definitive codec test than merely blanking the existing `[drivers32]` mappings. As a non-destructive alternative, replace those two mappings with `MSACM.imaadpcm=` and `MSACM.msadpcm=`; restore `imaadp32.acm` and `msadp32.acm` for the control run. The README warns that missing ADPCM decompression can terminate the title, so record an early codec error separately from a hang.

5. **Isolate MCI/QuickTime device mappings.** As a lower-confidence experiment, replace the relevant lines in the existing `WINDOWS/SYSTEM.INI` `[mci]` section with:

   ```ini
   cdaudio=
   waveaudio=
   avivideo=
   MPEGVideo=
   ```

   Also try changing the existing `[Sound 32]` value in `WINDOWS/QTW.INI` to `DisableAutoRateAdjust=0`. These test MCI/QuickTime device and rate-adjustment behavior; they do not prove that MAHB uses MCI directly. A further QuickTime-only control is to launch `C:\WINDOWS\PLAY32.EXE C:\WINDOWS\SAMPLE.MOV` during preparation and close it before shutdown.

## CONFIDENCE

- **High:** the 315-function PE import list, dynamic DLL names and load sites, direct waveOut call sites, SAMPLER's NE module/import mapping, and the exact self-jump at `0x494876`.
- **Medium:** the ACM DONE wait is a genuine unbounded sound wait and a useful hang candidate. The stock MSACM32 success path sets DONE, so this is not proof that the observed hang is caused by that loop.
- **Medium-low:** QTIM32's queue-drain loop at `0x3d11ee9e` can also spin if media never completes.
- **Medium for the name-related candidate, low for the exact OK binding:** `SetDressUpName` activation at `0x416b20` has a concrete `WIMB76cn` sound call and a matching ADPCM MNT asset. The `MAHBUser.dat` file-wrapper chain is clear, but the OK-button-to-action binding and the complete linked media payloads were not recovered.
- No emulator or browser was run. No source file other than this report was edited, and no git command that changes state was run.

## Checks and references used for format/API decoding

Checks run included direct PE import parsing, `objdump -d -M intel`, targeted string/xref searches, NE import/relocation parsing, CFB/LINK inspection, hash comparison, Python syntax compilation, and Node syntax checks. The self-jump search returned:

```text
183730:  485f89: jmp    0x485f89
205175:  494876: jmp    0x494876
```

Targeted vtable/resource checks returned:

```text
vtable 0x4e94f8+0x40 -> 0x416b20
vtable 0x4eef28+0x40 -> 0x45faf7
literal 0x50cf40 = WIMB76cn
WIMB76CN.WAV declared 49697 format/channels/rate/bits 2 1 22050 4 data 49607
```

The final syntax and whitespace checks produced no errors. `df -h ~` reported 4.3 GB available after scratch cleanup.

References used for format and constant decoding:

- PE/NE format: https://fileformats.org/code/program/exe/ne/header/ and https://fileformats.org/code/program/exe/ne/module-references/
- DirectSound interface: https://raw.githubusercontent.com/wine-mirror/wine/master/include/dsound.h
- ACM constants and stream API: https://raw.githubusercontent.com/reactos/reactos/master/sdk/include/psdk/msacm.h and https://learn.microsoft.com/en-us/windows/win32/api/msacm/nf-msacm-acmstreamconvert
- ACM open flags: https://learn.microsoft.com/en-us/windows/win32/api/msacm/nf-msacm-acmstreamopen
- CREG format: https://github.com/libyal/libcreg/blob/main/documentation/Windows%209x%20Registry%20File%20%28CREG%29%20format.asciidoc
- DOSBox-X sound configuration: https://github.com/joncampbell123/dosbox-x/blob/master/dosbox-x.reference.conf
- WININIT `[rename]` syntax and `NUL` deletion: https://ftp.zx.net.nz/pub/archive/ftp.microsoft.com/MISC/KB/en-us/140/570.HTM
- Installed documentation read from the C: image: `PROGRA~1/DKMULT~1/MYAMAZ~1/README.WRI` (sections 3.3 and 6.1–6.2).

## Resolution (2026-12-19)

The wait was a wave buffer that never finished because of the IRQ mismatch: the active Windows SB16 driver used BootConfig IRQ 7, while the emulated Sound Blaster conf said `irq=5`. With `irq=7`, the app-prepared C: passed; OK closed the prompt, "Take me apart" opened, and "Show me" opened the Brain card.

The **NEXT EXPERIMENTS** list above is superseded. The `nosound` host-mixer test (item 1), `sbtype=none` (item 2), the `dsound.dll` rename/deletion through WININIT.INI (item 3), and the ADPCM codec deletion (item 4) are now moot: they do not address the IRQ mismatch. The WININIT.INI lead was a red herring (the hang survived a restart that applied it), and the tested QTW.INI difference was not the cause.

Sound audibility remains unknown because the headless harness has no speakers. A fresh install with the prepare on IRQ 7 passed too (removed and reinstalled from Add games in 460 s, no retry, stored conf `irq=7`): OK closed the prompt, "Take me apart" opened and "Beat the bomb" started its fuse (`docs/screenshots/dk-win95/app-12-fresh-install-name-ok-closes.png`, `app-13-fresh-install-beat-the-bomb.png`).
