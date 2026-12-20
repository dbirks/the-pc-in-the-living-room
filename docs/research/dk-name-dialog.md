Resolved 2026-12-19: see Resolution below.

# DK My Amazing Human Body — why the name prompt does not close

Static, code/text-only investigation of the prepared Windows 95 C: drives. No emulator was run and no game media was copied into the repository.

## Inputs and method

| image | role | bytes |
| --- | --- | ---: |
| `~/.cache/rl-work/win95-dosboxx/www/os/drive-c-dk.img` | spike C: that reached the name prompt and Contents | 131,604,992 |
| `~/.cache/rl-work/ad-check/dk-c.img` | app C: exported after the failing play session | 131,604,992 |
| `~/.cache/rl-work/win95-dosboxx/www/os/drive-c.img` | base image before preparation | 131,604,992 |

A cached FAT16 reader walked every active directory recursively, hashed every active file with SHA-256, and separately scanned deleted directory records. The reader used the repository's `fat16Volume`/`fat16FreeClusters` geometry and the same FAT chain rules as `src/runtime/fat16.ts`. The cached reader was corrected for VFAT long-name chunk order after raw records showed that the repository helper reverses multi-record long names; short 8.3 paths and all content hashes are unaffected. No source file was changed.

The registry files use the Windows 9x `CREG` format, not NT's `REGF` format. Targeted keys and values were decoded from `RGDB` blocks and checked against raw strings. `MAHB.EXE` was inspected with strings and `objdump`; no symbols are present.

ADR 0033 plays with `noSaves: true`: both images are read into emulator memory and guest writes are discarded at the end. Thus the app's OPFS C: can remain a prepare-time snapshot even when it is exported after a play session, while the spike C: includes later writes. The diff proves different stored states; it does not prove that the app never performed those steps in memory.

## Inventory


| image | active files | active directories | file bytes | free clusters | free bytes | reader errors |
| --- | --- | --- | --- | --- | --- | --- |
| base | 1400 | 51 | 86829263 | 20932 | 42868736 | 0 |
| spike | 1505 | 62 | 103020030 | 12970 | 26562560 | 0 |
| app | 1543 | 62 | 106423123 | 11288 | 23117824 | 0 |


The FAT1 and FAT2 copies are identical in all three images; no bad clusters were found. Free space is therefore not the immediate explanation: the app still has about 22 MiB free.

## Spike C: versus app C: — complete active-file diff

All 62 active directories occur in both images. There are no directory-only differences and no long-name-only differences. The following tables include every file that exists on only one side and every same-path file whose size or SHA-256 differs. Identical files are not repeated.

### Summary


| only in spike files | only in app files | same path, size/content changed | name-only changes |
| --- | --- | --- | --- |
| 16 | 54 | 43 | 0 |


### Files only in the spike C:


| path | 8.3 path | bytes | SHA-256 |
| --- | --- | --- | --- |
| Program Files/directx/setup/DSETUP.DLL | PROGRA~1/DIRECTX/SETUP/DSETUP.DLL | 24576 | 5b4e2fb6e03daf95bbc5da013c0696cabc2f1df3260c9fce9b79cc5145b63caa |
| Program Files/directx/setup/DSETUP6E.DLL | PROGRA~1/DIRECTX/SETUP/DSETUP6E.DLL | 45296 | 4abd94dece3d5e5ccb1976b2234c3cee2b4c045f4c50d4bfc320a57fe7fdee38 |
| Program Files/directx/setup/DSETUP6J.DLL | PROGRA~1/DIRECTX/SETUP/DSETUP6J.DLL | 45040 | 2e1e40eaeaeb7a759776b1c83f679b0da14a68f33b5b2bf04c5037e38ca08d7b |
| Program Files/directx/setup/DSETUPE.DLL | PROGRA~1/DIRECTX/SETUP/DSETUPE.DLL | 46080 | 0999a8d0b8301aba8130c4699274f0c5a114bc6fd8a8c7d767dc1a8eb5aadb29 |
| Program Files/directx/setup/DSETUPJ.DLL | PROGRA~1/DIRECTX/SETUP/DSETUPJ.DLL | 46080 | b0c79a2743399c5d98fbcc28100bd574e286399ab43e63ab04388af5324e4418 |
| Program Files/directx/setup/DXSETUP.EXE | PROGRA~1/DIRECTX/SETUP/DXSETUP.EXE | 37888 | b7f69a8340348629888074bce9685c790a1f2cff2f1a0759830ddd5294dd1605 |
| WINDOWS/SYSTEM/D3DRG24X.DLL | WINDOWS/SYSTEM/D3DRG24X.DLL | 151552 | 982af21676c9cdda92cedb123ac036f6e27f64c4d023b99882d7de3b4d39984a |
| WINDOWS/SYSTEM/D3DRG32X.DLL | WINDOWS/SYSTEM/D3DRG32X.DLL | 150016 | 35b4e8c18022d35fa4ab7f0f9c6d7971c17fc848621c8ae84abff179ec5473bc |
| WINDOWS/SYSTEM/D3DRG55X.DLL | WINDOWS/SYSTEM/D3DRG55X.DLL | 249344 | e65edc166b6bc30ecb0acd7e797fd239123583eddd181a97c03eac01eeda1302 |
| WINDOWS/SYSTEM/D3DRG56X.DLL | WINDOWS/SYSTEM/D3DRG56X.DLL | 249344 | 9f8d3b83710713d29e45b07066698e685dd18c2a5ee427f5e5b9c7d06203cceb |
| WINDOWS/SYSTEM/D3DRG8X.DLL | WINDOWS/SYSTEM/D3DRG8X.DLL | 206848 | c1b6d74532001b58fe7abb816d7f5ef4ee00245c3536d0e498de5392f33b55c7 |
| WINDOWS/SYSTEM/D3DRGBXF.DLL | WINDOWS/SYSTEM/D3DRGBXF.DLL | 106496 | 1f5dfaf737ea710284d530db04ab11f2408af9a93ba90cc763811170929112c4 |
| WINDOWS/SYSTEM/DINPUT.DLL | WINDOWS/SYSTEM/DINPUT.DLL | 37376 | 6bd23221cf83565b923131986a9daa6297bf12804dbcb41ee159bb3d8aab6f85 |
| WINDOWS/SYSTEM/DPLAYX.DLL | WINDOWS/SYSTEM/DPLAYX.DLL | 85552 | b2978e7110d359ee1038783f95871b40eea22838ecc9b38965dc02806472d113 |
| WINDOWS/SYSTEM/DPMODEMX.DLL | WINDOWS/SYSTEM/DPMODEMX.DLL | 28232 | 499bfbd9fef7e777ff4b06f85aec79a578fef80326663d65ce619b0ec560b2f5 |
| WINDOWS/SYSTEM/DPWSOCKX.DLL | WINDOWS/SYSTEM/DPWSOCKX.DLL | 21072 | 6b9a1f2b794b045f57e0a9b4a8ff9805b931f0e875857171c63b894345ef42c9 |


### Files only in the app C:


| path | 8.3 path | bytes | SHA-256 |
| --- | --- | --- | --- |
| Program Files/directx/setup/ACE01C3.TMP | PROGRA~1/DIRECTX/SETUP/ACE01C3.TMP | 24576 | 5b4e2fb6e03daf95bbc5da013c0696cabc2f1df3260c9fce9b79cc5145b63caa |
| Program Files/directx/setup/ACE01C4.TMP | PROGRA~1/DIRECTX/SETUP/ACE01C4.TMP | 46080 | b0c79a2743399c5d98fbcc28100bd574e286399ab43e63ab04388af5324e4418 |
| Program Files/directx/setup/ACE01C5.TMP | PROGRA~1/DIRECTX/SETUP/ACE01C5.TMP | 45296 | 4abd94dece3d5e5ccb1976b2234c3cee2b4c045f4c50d4bfc320a57fe7fdee38 |
| Program Files/directx/setup/ACE1C2.TMP | PROGRA~1/DIRECTX/SETUP/ACE1C2.TMP | 37888 | b7f69a8340348629888074bce9685c790a1f2cff2f1a0759830ddd5294dd1605 |
| Program Files/directx/setup/ACE1C3.TMP | PROGRA~1/DIRECTX/SETUP/ACE1C3.TMP | 46080 | 0999a8d0b8301aba8130c4699274f0c5a114bc6fd8a8c7d767dc1a8eb5aadb29 |
| Program Files/directx/setup/ACE1C4.TMP | PROGRA~1/DIRECTX/SETUP/ACE1C4.TMP | 45040 | 2e1e40eaeaeb7a759776b1c83f679b0da14a68f33b5b2bf04c5037e38ca08d7b |
| WINDOWS/SYSTEM/ACE01A3.TMP | WINDOWS/SYSTEM/ACE01A3.TMP | 206848 | c1b6d74532001b58fe7abb816d7f5ef4ee00245c3536d0e498de5392f33b55c7 |
| WINDOWS/SYSTEM/ACE01C1.TMP | WINDOWS/SYSTEM/ACE01C1.TMP | 37376 | 6bd23221cf83565b923131986a9daa6297bf12804dbcb41ee159bb3d8aab6f85 |
| WINDOWS/SYSTEM/ACE163.TMP | WINDOWS/SYSTEM/ACE163.TMP | 32768 | be8a33be3ac8ef8559eb2bbd76c2973af7f8fec0bbc9467b9fd702f35da6885c |
| WINDOWS/SYSTEM/ACE164.TMP | WINDOWS/SYSTEM/ACE164.TMP | 42943 | 4e3dc9d25bee564cbd0688bd5140164e34282b1bfd23105e3ff091fc32fddd9e |
| WINDOWS/SYSTEM/ACE165.TMP | WINDOWS/SYSTEM/ACE165.TMP | 114176 | 857b3d1e2743014a4c224b13739b42dc7ab94d91a76d84fdcb40d11a79f18211 |
| WINDOWS/SYSTEM/ACE170.TMP | WINDOWS/SYSTEM/ACE170.TMP | 161280 | 42335b3f306d751100466e9a33ae5e0c2a0c6cd8108411a1799d2273a11b8c48 |
| WINDOWS/SYSTEM/ACE171.TMP | WINDOWS/SYSTEM/ACE171.TMP | 23488 | 8f37a49001df471f5b013d84397d1a8b6c92b61465648ddd845eb85c97da9938 |
| WINDOWS/SYSTEM/ACE172.TMP | WINDOWS/SYSTEM/ACE172.TMP | 275968 | 87683194d12694183bb38f15d21425297dc92854a2e5313f019e99e9e34529dd |
| WINDOWS/SYSTEM/ACE174.TMP | WINDOWS/SYSTEM/ACE174.TMP | 70656 | eb53b2785594e5771516fdc51dd7078206b575bbbf90d83f4d87d835a4a65f97 |
| WINDOWS/SYSTEM/ACE175.TMP | WINDOWS/SYSTEM/ACE175.TMP | 71680 | 4e69d2c564010e5ae30fd21e21728263adc5577251d35224436bee7595a59cbb |
| WINDOWS/SYSTEM/ACE180.TMP | WINDOWS/SYSTEM/ACE180.TMP | 101376 | 443e6b1a4820da48004f4390637fdacf30c052551cd9d60dd88adb8036d0fe32 |
| WINDOWS/SYSTEM/ACE181.TMP | WINDOWS/SYSTEM/ACE181.TMP | 101888 | 7fe36426df2331da622d270b27418202a96d62f0a2073c30387e0beb339763d6 |
| WINDOWS/SYSTEM/ACE182.TMP | WINDOWS/SYSTEM/ACE182.TMP | 450048 | 4b306074c125947611905e2b33e663742563eed9a811c00bbac4caf96266c286 |
| WINDOWS/SYSTEM/ACE185.TMP | WINDOWS/SYSTEM/ACE185.TMP | 451072 | 1841e24e33041eb053ec4e395666a23956848737c4065c201db2c1e4afbf1f7e |
| WINDOWS/SYSTEM/ACE191.TMP | WINDOWS/SYSTEM/ACE191.TMP | 122368 | 2ba14ddf6f634039137c6aee008c92f43e72cc42f384c35017b412b82f52c36b |
| WINDOWS/SYSTEM/ACE192.TMP | WINDOWS/SYSTEM/ACE192.TMP | 122368 | a8c0b50491c5eb5a408230695e3d6172a8e7f68f06aaded9552e997de8e92a4a |
| WINDOWS/SYSTEM/ACE193.TMP | WINDOWS/SYSTEM/ACE193.TMP | 201728 | 97a47bf5931246b1084caece5b1a521d7f19ea10af859c90d07c3e3ff368a575 |
| WINDOWS/SYSTEM/ACE194.TMP | WINDOWS/SYSTEM/ACE194.TMP | 202240 | fcf066ec2d9b9a70a3aaaf5f02b93da602c6b2e1d63bf1f92cb15b2ee76cec71 |
| WINDOWS/SYSTEM/ACE1A0.TMP | WINDOWS/SYSTEM/ACE1A0.TMP | 146944 | 136572273fd4f55aee32d5d94d18eac57008bbdf1253759d35e52550f989d49d |
| WINDOWS/SYSTEM/ACE1A1.TMP | WINDOWS/SYSTEM/ACE1A1.TMP | 145920 | ac8d7d66bd7b9e43a43fe07b93fc8c236bd8ef97d8bcf3f23f85d15a350b719c |
| WINDOWS/SYSTEM/ACE1A2.TMP | WINDOWS/SYSTEM/ACE1A2.TMP | 106496 | 1f5dfaf737ea710284d530db04ab11f2408af9a93ba90cc763811170929112c4 |
| WINDOWS/SYSTEM/ACE1A4.TMP | WINDOWS/SYSTEM/ACE1A4.TMP | 249344 | e65edc166b6bc30ecb0acd7e797fd239123583eddd181a97c03eac01eeda1302 |
| WINDOWS/SYSTEM/ACE1B0.TMP | WINDOWS/SYSTEM/ACE1B0.TMP | 249344 | 9f8d3b83710713d29e45b07066698e685dd18c2a5ee427f5e5b9c7d06203cceb |
| WINDOWS/SYSTEM/ACE1B1.TMP | WINDOWS/SYSTEM/ACE1B1.TMP | 151552 | 982af21676c9cdda92cedb123ac036f6e27f64c4d023b99882d7de3b4d39984a |
| WINDOWS/SYSTEM/ACE1B2.TMP | WINDOWS/SYSTEM/ACE1B2.TMP | 150016 | 35b4e8c18022d35fa4ab7f0f9c6d7971c17fc848621c8ae84abff179ec5473bc |
| WINDOWS/SYSTEM/ACE1B3.TMP | WINDOWS/SYSTEM/ACE1B3.TMP | 110080 | 42ba3f1855489a2ac6d10d1bbfdb4189a6911433ca0894d9983a42f1ec350ac8 |
| WINDOWS/SYSTEM/ACE1B4.TMP | WINDOWS/SYSTEM/ACE1B4.TMP | 85552 | b2978e7110d359ee1038783f95871b40eea22838ecc9b38965dc02806472d113 |
| WINDOWS/SYSTEM/ACE1B5.TMP | WINDOWS/SYSTEM/ACE1B5.TMP | 28232 | 499bfbd9fef7e777ff4b06f85aec79a578fef80326663d65ce619b0ec560b2f5 |
| WINDOWS/SYSTEM/ACE1C0.TMP | WINDOWS/SYSTEM/ACE1C0.TMP | 21072 | 6b9a1f2b794b045f57e0a9b4a8ff9805b931f0e875857171c63b894345ef42c9 |
| WINDOWS/SYSTEM/ACE1C1.TMP | WINDOWS/SYSTEM/ACE1C1.TMP | 28244 | 5b40246c4946d74399b0d0f803bbf03ab66cfc359fb595f71c2e308466ae7ca9 |
| WINDOWS/SYSTEM/ACE1C2.TMP | WINDOWS/SYSTEM/ACE1C2.TMP | 71168 | 2f81c05eb6816506098fcedad4691c3752f8295635187ceb593fc39ed49f6805 |
| WINDOWS/SYSTEM/CSPMAN.001 | WINDOWS/SYSTEM/CSPMAN.001 | 18576 | 9d9cde0f65768263bd14c77d305dbbdcdf4419d942a05bdce43cb5cc1fedb9ad |
| WINDOWS/SYSTEM/CSPMAN.002 | WINDOWS/SYSTEM/CSPMAN.002 | 18576 | 9d9cde0f65768263bd14c77d305dbbdcdf4419d942a05bdce43cb5cc1fedb9ad |
| WINDOWS/SYSTEM/SB16.001 | WINDOWS/SYSTEM/SB16.001 | 74339 | 72c5f17b954346266bd4260e78b0c82a260433b96a83a4ccd17cd9825c7262a8 |
| WINDOWS/SYSTEM/SB16.002 | WINDOWS/SYSTEM/SB16.002 | 74339 | 72c5f17b954346266bd4260e78b0c82a260433b96a83a4ccd17cd9825c7262a8 |
| WINDOWS/SYSTEM/SB16SND.001 | WINDOWS/SYSTEM/SB16SND.001 | 54752 | 80ce9c76b0cabde8748ac5f03fbf0ee3e9c6f18991f38863d280ed45763d6303 |
| WINDOWS/SYSTEM/SB16SND.002 | WINDOWS/SYSTEM/SB16SND.002 | 54752 | 80ce9c76b0cabde8748ac5f03fbf0ee3e9c6f18991f38863d280ed45763d6303 |
| WINDOWS/SYSTEM/SBFM.001 | WINDOWS/SYSTEM/SBFM.001 | 4128 | 1e5ae8c81df421d292b92c1bd4cce363f0b736960ebcbc28d17c3ec0a0352e5d |
| WINDOWS/SYSTEM/SBFM.002 | WINDOWS/SYSTEM/SBFM.002 | 4128 | 1e5ae8c81df421d292b92c1bd4cce363f0b736960ebcbc28d17c3ec0a0352e5d |
| WINDOWS/SYSTEM/WFM0200.001 | WINDOWS/SYSTEM/WFM0200.001 | 13456 | 6ce9a0f662b13f23bb22fb82074a83611d4c05788a1a9d780ac5845fb831a62d |
| WINDOWS/SYSTEM/WFM0200A.001 | WINDOWS/SYSTEM/WFM0200A.001 | 2238 | fecd9e22612ca089412b30a72688544b166d8e84dee4cb09adb1359e9fedca14 |
| WINDOWS/SYSTEM/WFM0201.001 | WINDOWS/SYSTEM/WFM0201.001 | 5184 | a17ee3d88f2dbc37113a6b20882517f905245270ec988640a32e8653f52cf42a |
| WINDOWS/SYSTEM/WFM0201A.001 | WINDOWS/SYSTEM/WFM0201A.001 | 6776 | a917422449b168714a955afeabfb7ff825f5e12a79353f499530b0d410ea75b4 |
| WINDOWS/SYSTEM/WFM0202.001 | WINDOWS/SYSTEM/WFM0202.001 | 9056 | e9767e4b996a587ca4d60a4ae81bb97c8e0661c34ee011613436eab9444f3dae |
| WINDOWS/SYSTEM/WFM0202A.001 | WINDOWS/SYSTEM/WFM0202A.001 | 9004 | 1a366490e6ed0c2bcec52bfe9a81dc61be51f0f3a6ba49ea815de23cb6e71671 |
| WINDOWS/SYSTEM/WFM0203.001 | WINDOWS/SYSTEM/WFM0203.001 | 9056 | e72f35da00ea237356c5140c3cfe57b1954a995e72fc70b5941a4082c9cd806d |
| WINDOWS/SYSTEM/WFM0203A.001 | WINDOWS/SYSTEM/WFM0203A.001 | 9004 | edb3a97141d29ef53ad56dcb5995cd095890c3ab9225c5211da559afc3d4153a |
| WINDOWS/wininit.ini | WINDOWS/WININIT.INI | 3286 | d6a16132f0f0332689437356dadc6cfcb1e559978f546c191313e80800ccd216 |


### Same path, different size or contents


| path | 8.3 path | spike bytes | app bytes | spike SHA-256 | app SHA-256 |
| --- | --- | --- | --- | --- | --- |
| Program Files/DK Multimedia/My Amazing Human Body/MAHB.EXE | PROGRA~1/DKMULT~1/MYAMAZ~1/MAHB.EXE | 2382848 | 2382848 | 4b30c347f43c879851108d0960e58965cae4bbdf7f0148896b0aa482cfadbd06 | da8354debc4dcdeef9162f874f3223b6191a8ed19676d2dc485af324c3b3cd09 |
| WINDOWS/INF/DRVDATA.BIN | WINDOWS/INF/DRVDATA.BIN | 208231 | 197171 | 766a9fdb7007fb77206383bb2bcc85d7ab6e76d473339d2bf359d1b25997d1c7 | 550f3c47504fbab24732fe640d2433d78d7509f74180e956722ac99bed1e1ceb |
| WINDOWS/INF/DRVIDX.BIN | WINDOWS/INF/DRVIDX.BIN | 690958 | 657428 | 1f31a9bf8ec437ed9df174b4e3e0e8b24bcc9bf671c3ac6e198dbd87eb63d3f4 | bd836d4c726e818887c08a20d547c940b964db2c9cf3e492818d7eade9143c0f |
| WINDOWS/QTW.INI | WINDOWS/QTW.INI | 174 | 84 | 14a75bbfdcd6e9af3184e767c07f6c89f3458c59ebc23a2e01673885818993cd | 5d8904fa64c8c9ab67e9dfd75c4b5e037bfcaa8cb54c663fb0ce884c10740653 |
| WINDOWS/ShellIconCache | WINDOWS/SHELLI~1 | 140828 | 140734 | b9a4d754e45827dd64c2820f1045ff08128fd090e71f5588f8b46830dafcc5a2 | ec74cc95c035a4283d09ad65705a8ebe081c24f99f9e357ea839c71f8faad295 |
| WINDOWS/Start Menu/Programs/DK Multimedia/DK Multimedia Ordering Information.lnk | WINDOWS/STARTM~1/PROGRAMS/DKMULT~1/DKMULT~1.LNK | 515 | 515 | 5f8dc771e52886bb31e58ef880adb07847653302a11d0db138a6ac5bacf79a6b | dcb2950faf50dbe4505eab701d8e8c03907c9adba934d0556cb98c3c7bfd436d |
| WINDOWS/Start Menu/Programs/DK Multimedia/My Amazing Human Body Read Me.lnk | WINDOWS/STARTM~1/PROGRAMS/DKMULT~1/MYAMAZ~2.LNK | 518 | 518 | 9ccaacd2a765c621ab0a094dc67e32b7c25128c3454e8088395f82f097f7401d | 0e34f4c79d525a16520b4eacafd30e8b55c7394d9db18953b6dc8cc2aa3af210 |
| WINDOWS/Start Menu/Programs/DK Multimedia/My Amazing Human Body Uninstall.lnk | WINDOWS/STARTM~1/PROGRAMS/DKMULT~1/MYAMAZ~3.LNK | 500 | 500 | 30f1336dcc953de1970e9c77e6181f0e28aa31cc4666654052a86a710368dfeb | 003c1149ac1c741a09348127eef9c847b05f6220465d03673f9842969d742b93 |
| WINDOWS/Start Menu/Programs/DK Multimedia/My Amazing Human Body.lnk | WINDOWS/STARTM~1/PROGRAMS/DKMULT~1/MYAMAZ~1.LNK | 512 | 512 | 55312762b85d81951ff863459080cb692141a469b1f33698e1fef54435586c84 | f8dd63740b059d1e8cd93896209569aa3d980186c8837708f97a0a257863f28d |
| WINDOWS/Start Menu/Programs/QuickTime for Windows/Movie Player 32-bit.lnk | WINDOWS/STARTM~1/PROGRAMS/QUICKT~1/MOVIEP~1.LNK | 285 | 285 | 4f1bbd2735ad59a40fde8eea7366231943e9fb51a408ee4808bfc44d0d7b3aa0 | 14ff7f92e1aabe4da7ab112b7008f8d896aabd839c4d16e4eb2afaa0c6c4d071 |
| WINDOWS/Start Menu/Programs/QuickTime for Windows/Picture Viewer 32-bit.lnk | WINDOWS/STARTM~1/PROGRAMS/QUICKT~1/PICTUR~1.LNK | 285 | 285 | 8489b5f2f252dad592f993407286ae394220872acfbd1458c2695319a8dc0822 | 572b6775407feefd23a64615f1fbfe3d9f09ac5a3f8dc436f218dbabbf59f8d6 |
| WINDOWS/Start Menu/Programs/QuickTime for Windows/QuickTime Read Me 32-bit.lnk | WINDOWS/STARTM~1/PROGRAMS/QUICKT~1/QUICKT~1.LNK | 291 | 291 | 347beaa7f0e70d307fe3da5bd5f743dbd67d3f2293b4bfa2945f6a6302f72c38 | f947c13097886d658d08bc6edf3d354cccbe45405831b7fecb7d6f617c2a64af |
| WINDOWS/Start Menu/Programs/QuickTime for Windows/Reinstall QuickTime 32-bit.lnk | WINDOWS/STARTM~1/PROGRAMS/QUICKT~1/REINST~1.LNK | 291 | 291 | 0d79d5ddfcd969fabba0e534e8a5b5e7ad70e879127e84a3e604cbfa08d42091 | f6e53e5240bdaddd94b23a4c128aa607ed328ad429328d475b7db8a8f529dccf |
| WINDOWS/Start Menu/Programs/QuickTime for Windows/Uninstall QuickTime 32-bit.lnk | WINDOWS/STARTM~1/PROGRAMS/QUICKT~1/UNINST~1.LNK | 291 | 291 | a92bc86fda900a1348d7817dbc9ff1cd737a523e979c48313463f0347cb31524 | 2706b8d772385703fe5936971df0963ac139727955579b79970cc872f0aeb897 |
| WINDOWS/SYSINI.QTW | WINDOWS/SYSINI.QTW | 1455 | 1425 | 97a565ad59c5993e3034a4d599a538abc5a08642ca16622f2884ff192b289b9d | 3681b2c8c43ef33eb8ddd1c4bf02063f047935bae1444c73356b4d23e85a1dfd |
| WINDOWS/SYSTEM.DA0 | WINDOWS/SYSTEM.DA0 | 637200 | 620692 | 3816249023055de7a520d9e206bd97a441f8a3a4e651481173a03d90990926c1 | a3ae429b0a82c8a70d53c3ecda686d3acaaa221fce51d62923eb1640bb28c04e |
| WINDOWS/SYSTEM.DAT | WINDOWS/SYSTEM.DAT | 637200 | 637184 | 735c485dba2965ddc00dbfeb74923dbbb1c173e7cb8531702319af61c9d604c0 | 2afaf500d05926b3511c04e16d6183626b18324a0170eb2c4b54be1aeee5b70c |
| WINDOWS/SYSTEM/D3DHALF.DLL | WINDOWS/SYSTEM/D3DHALF.DLL | 110080 | 107008 | 42ba3f1855489a2ac6d10d1bbfdb4189a6911433ca0894d9983a42f1ec350ac8 | 865619909c26f5a97842986948ecd66c8d1b1b6be7b6cc832cd3822aa3e976b0 |
| WINDOWS/SYSTEM/D3DIM.DLL | WINDOWS/SYSTEM/D3DIM.DLL | 71680 | 68096 | 4e69d2c564010e5ae30fd21e21728263adc5577251d35224436bee7595a59cbb | c59961d64a2263add59e2b9a4bf3140e831afdbe432a9cf084d2226ca06efec2 |
| WINDOWS/SYSTEM/D3DRAMPF.DLL | WINDOWS/SYSTEM/D3DRAMPF.DLL | 101376 | 110080 | 443e6b1a4820da48004f4390637fdacf30c052551cd9d60dd88adb8036d0fe32 | 5f3998aa7da4a4d8a6db17302e2a8a0f0c8535c0ba76e73872dafd5aa3397a9d |
| WINDOWS/SYSTEM/D3DRG16F.DLL | WINDOWS/SYSTEM/D3DRG16F.DLL | 202240 | 217088 | fcf066ec2d9b9a70a3aaaf5f02b93da602c6b2e1d63bf1f92cb15b2ee76cec71 | 4cc1e490831d5ce4c9b2f8d439dd55d2149b11a853b8e845b7a4d727c8369e33 |
| WINDOWS/SYSTEM/D3DRG24F.DLL | WINDOWS/SYSTEM/D3DRG24F.DLL | 146944 | 156672 | 136572273fd4f55aee32d5d94d18eac57008bbdf1253759d35e52550f989d49d | a6b6750f24fa910b86c40a5b97b629a772b22f2b3089dbf2ec4a5ca3378da31c |
| WINDOWS/SYSTEM/D3DRG32F.DLL | WINDOWS/SYSTEM/D3DRG32F.DLL | 145920 | 154624 | ac8d7d66bd7b9e43a43fe07b93fc8c236bd8ef97d8bcf3f23f85d15a350b719c | 1924053aadadfe45e3722486b5653b4b6e2afa250d11f035fd512df9c3af5881 |
| WINDOWS/SYSTEM/D3DRG8F.DLL | WINDOWS/SYSTEM/D3DRG8F.DLL | 201728 | 217088 | 97a47bf5931246b1084caece5b1a521d7f19ea10af859c90d07c3e3ff368a575 | 3e62c22a108b95f3c55fba705696d20455f28bec0297f45ee92e77a2ba4a9f6d |
| WINDOWS/SYSTEM/D3DRGBF.DLL | WINDOWS/SYSTEM/D3DRGBF.DLL | 101888 | 110080 | 7fe36426df2331da622d270b27418202a96d62f0a2073c30387e0beb339763d6 | 3cbc76c02fd8bae7f109669947c4f75ade5d8959e2147bf96a7baeb1ab6d4d51 |
| WINDOWS/SYSTEM/D3DRM.DLL | WINDOWS/SYSTEM/D3DRM.DLL | 275968 | 282112 | 87683194d12694183bb38f15d21425297dc92854a2e5313f019e99e9e34529dd | 262cd38a83ecb729df72672f6137bcf64ff51b32743aceb1266a59e4783d9003 |
| WINDOWS/SYSTEM/D3DRM16F.DLL | WINDOWS/SYSTEM/D3DRM16F.DLL | 451072 | 470528 | 1841e24e33041eb053ec4e395666a23956848737c4065c201db2c1e4afbf1f7e | 064e2dc63d7c4374e65bb278db90019237222a4169eb89896e4d49c7e15c9be0 |
| WINDOWS/SYSTEM/D3DRM24F.DLL | WINDOWS/SYSTEM/D3DRM24F.DLL | 122368 | 137216 | 2ba14ddf6f634039137c6aee008c92f43e72cc42f384c35017b412b82f52c36b | 529a9772eb741587f14e34b77e7a52c5301d95c842cb38a9b367a5c9d5b7de2b |
| WINDOWS/SYSTEM/D3DRM32F.DLL | WINDOWS/SYSTEM/D3DRM32F.DLL | 122368 | 134656 | a8c0b50491c5eb5a408230695e3d6172a8e7f68f06aaded9552e997de8e92a4a | e8c938f77b589197f4b67e059f53e3a2f130ab65bb1ee55ca3db5833b23b4c7a |
| WINDOWS/SYSTEM/D3DRM8F.DLL | WINDOWS/SYSTEM/D3DRM8F.DLL | 450048 | 469504 | 4b306074c125947611905e2b33e663742563eed9a811c00bbac4caf96266c286 | 3f0cc55cca31d6d167ff078acbc8aaaf52b738faf4066ca2c805cd99ee58a491 |
| WINDOWS/SYSTEM/D3DXOF.DLL | WINDOWS/SYSTEM/D3DXOF.DLL | 70656 | 72704 | eb53b2785594e5771516fdc51dd7078206b575bbbf90d83f4d87d835a4a65f97 | b8580f219ad59e3d0b410b58f5ec3eda1f6b3d6105947ec1da0bd1b917a703ee |
| WINDOWS/SYSTEM/DDHELP.EXE | WINDOWS/SYSTEM/DDHELP.EXE | 32768 | 31744 | be8a33be3ac8ef8559eb2bbd76c2973af7f8fec0bbc9467b9fd702f35da6885c | 657676b9a1ab8997f3ea35645cc6c1dfd6f112e77134268e1153ab62c4e6171e |
| WINDOWS/SYSTEM/DDRAW.DLL | WINDOWS/SYSTEM/DDRAW.DLL | 161280 | 159744 | 42335b3f306d751100466e9a33ae5e0c2a0c6cd8108411a1799d2273a11b8c48 | 1babb68ad4bf29c70a8211ba255c4044ce2cbb680d80bdf62013f528c14dcb9c |
| WINDOWS/SYSTEM/DDRAW16.DLL | WINDOWS/SYSTEM/DDRAW16.DLL | 23488 | 22992 | 8f37a49001df471f5b013d84397d1a8b6c92b61465648ddd845eb85c97da9938 | e1ba9b49e4db53224432535fcac9060db08fbe8ebd6548278b1ff30541df4f0b |
| WINDOWS/SYSTEM/DSOUND.DLL | WINDOWS/SYSTEM/DSOUND.DLL | 114176 | 86016 | 857b3d1e2743014a4c224b13739b42dc7ab94d91a76d84fdcb40d11a79f18211 | 7c52653b8de149243e36a0bb78c339cfa3e06a06917e2e29af92936683c2bc82 |
| WINDOWS/SYSTEM/DSOUND.VXD | WINDOWS/SYSTEM/DSOUND.VXD | 42943 | 17087 | 4e3dc9d25bee564cbd0688bd5140164e34282b1bfd23105e3ff091fc32fddd9e | f0c2b42acb7d3a3a0daf76b55c1062d30c9658464b3396214350621b60dc5a19 |
| WINDOWS/SYSTEM/JOY.CPL | WINDOWS/SYSTEM/JOY.CPL | 71168 | 51200 | 2f81c05eb6816506098fcedad4691c3752f8295635187ceb593fc39ed49f6805 | 9161e766e7708478005fe4b5d13c3237e101bc283c86b4fc0a5a2213e743e360 |
| WINDOWS/SYSTEM/SB16.VXD | WINDOWS/SYSTEM/SB16.VXD | 74339 | 74331 | 72c5f17b954346266bd4260e78b0c82a260433b96a83a4ccd17cd9825c7262a8 | 82a4603a98a82fa08d22d9505180a8f6848f37dbfca072d51df8d27f97ad16ab |
| WINDOWS/SYSTEM/SB16SND.DRV | WINDOWS/SYSTEM/SB16SND.DRV | 54752 | 54752 | 80ce9c76b0cabde8748ac5f03fbf0ee3e9c6f18991f38863d280ed45763d6303 | 97e0fdc1f581fdc688b6d3b9b8d00782237f1623378f5c91662907d409daf50e |
| WINDOWS/SYSTEM/VJOYD.VXD | WINDOWS/SYSTEM/VJOYD.VXD | 28244 | 20590 | 5b40246c4946d74399b0d0f803bbf03ab66cfc359fb595f71c2e308466ae7ca9 | 1e453290eb086a2f13c291f2aa0e998005d7f15008451872f0d893ec296432b0 |
| WINDOWS/USER.DA0 | WINDOWS/USER.DA0 | 53396 | 53396 | 8f8d8df35a2c8e852082424126abe5b94be37f71c69630c05570fb45f629d1f4 | 5f9c76e6bbbb6be0a596fb196c8ce0e08c07eeba348291a002aaad8783458b4a |
| WINDOWS/USER.DAT | WINDOWS/USER.DAT | 53396 | 53396 | 93d8a7fe42586be43fabe4833321b06217773e1f0781d6a04e42e1678af66a40 | 9b9d51976f9099fedcfa6f59bf1458d1b446f8ad8645b9fc1f2f60d3a9fc86ad |
| WINDOWS/WININIT.BAK | WINDOWS/WININIT.BAK | 3088 | 38 | 301a446c76d479e0b7945059664f0e7e1e11b730c54a4ffcfa7ba83b83393940 | 4946a0452215fffde25335e01be61a8d59aeecd14a19749f06c5ee451b1b63bd |


### Base-image comparisons (summary)

The base image was inventoried as well. These counts include directories; the complete spike/app tables above are the relevant comparison for the failure.


| comparison | only first files | only first dirs | only second files | only second dirs | changed files | name-only |
| --- | --- | --- | --- | --- | --- | --- |
| base_spike | 0 | 0 | 105 | 11 | 35 | 0 |
| base_app | 0 | 0 | 143 | 11 | 11 | 0 |


The large base-to-prepared differences are the expected DK, QuickTime, and DirectX installation payload. The important distinction is what happened **after** Setup, not merely which files Setup copied.

## Focused file and INI evidence


| file | spike: bytes / SHA-256 | app: bytes / SHA-256 | base: bytes / SHA-256 |
| --- | --- | --- | --- |
| WIN.INI | 5982 / `b4171e61805a43617a1f8ad24e73a4cd80e4235d3d399353446e57491936ce47` | 5982 / `b4171e61805a43617a1f8ad24e73a4cd80e4235d3d399353446e57491936ce47` | 5916 / `f7aeba5242268f59a6026721465cbcdbbd4c926e8064772e84067f593724dd6e` |
| SYSTEM.INI | 1442 / `6612cbe5b54a00d2d22c0a3577a3ed5ee5349b65893005318a44e91c215387e1` | 1442 / `6612cbe5b54a00d2d22c0a3577a3ed5ee5349b65893005318a44e91c215387e1` | 1455 / `97a565ad59c5993e3034a4d599a538abc5a08642ca16622f2884ff192b289b9d` |
| QTW.INI | 174 / `14a75bbfdcd6e9af3184e767c07f6c89f3458c59ebc23a2e01673885818993cd` | 84 / `5d8904fa64c8c9ab67e9dfd75c4b5e037bfcaa8cb54c663fb0ce884c10740653` | 28 / `4f4ed563f67a5f4fb656a7f46e49450f41cbbba2deac5fb77bf1968adbc9d10d` |
| SYSINI.QTW (backup) | 1455 / `97a565ad59c5993e3034a4d599a538abc5a08642ca16622f2884ff192b289b9d` | 1425 / `3681b2c8c43ef33eb8ddd1c4bf02063f047935bae1444c73356b4d23e85a1dfd` | missing |
| QTW.QTW | 57 / `7ede839b7e730207b0ed54f69eae8d851016a5d37ea8822e87529cb49902e83f` | 57 / `7ede839b7e730207b0ed54f69eae8d851016a5d37ea8822e87529cb49902e83f` | missing |
| RESULT.QTW | 39 / `e59e4a15ba114565a193b5cb1d7e8f6f72c6fc5607299e200b69a25e5892f674` | 39 / `e59e4a15ba114565a193b5cb1d7e8f6f72c6fc5607299e200b69a25e5892f674` | missing |
| WININIT.INI | missing | 3286 / `d6a16132f0f0332689437356dadc6cfcb1e559978f546c191313e80800ccd216` | missing |
| WININIT.BAK | 3088 / `301a446c76d479e0b7945059664f0e7e1e11b730c54a4ffcfa7ba83b83393940` | 38 / `4946a0452215fffde25335e01be61a8d59aeecd14a19749f06c5ee451b1b63bd` | 38 / `4946a0452215fffde25335e01be61a8d59aeecd14a19749f06c5ee451b1b63bd` |
| SYSTEM.DAT | 637200 / `735c485dba2965ddc00dbfeb74923dbbb1c173e7cb8531702319af61c9d604c0` | 637184 / `2afaf500d05926b3511c04e16d6183626b18324a0170eb2c4b54be1aeee5b70c` | 620692 / `a3ae429b0a82c8a70d53c3ecda686d3acaaa221fce51d62923eb1640bb28c04e` |
| SYSTEM.DA0 | 637200 / `3816249023055de7a520d9e206bd97a441f8a3a4e651481173a03d90990926c1` | 620692 / `a3ae429b0a82c8a70d53c3ecda686d3acaaa221fce51d62923eb1640bb28c04e` | 620692 / `04081cbf0e3913c346488c95365d09af8aea2cf94b8db58079e566286b76153f` |
| USER.DAT | 53396 / `93d8a7fe42586be43fabe4833321b06217773e1f0781d6a04e42e1678af66a40` | 53396 / `9b9d51976f9099fedcfa6f59bf1458d1b446f8ad8645b9fc1f2f60d3a9fc86ad` | 53396 / `5f9c76e6bbbb6be0a596fb196c8ce0e08c07eeba348291a002aaad8783458b4a` |
| USER.DA0 | 53396 / `8f8d8df35a2c8e852082424126abe5b94be37f71c69630c05570fb45f629d1f4` | 53396 / `5f9c76e6bbbb6be0a596fb196c8ce0e08c07eeba348291a002aaad8783458b4a` | 53396 / `fde2deb87bb3496283754298256666478ddf247e7982279883ef56ff9444c6fb` |


### `QTW.INI`: the app lacks the runtime video-hardware section

Spike:

```ini
[Video]
Optimize=Driver

[QTWComplete]

[Sound 32]
DisableAutoRateAdjust=1

[QuickTime for Windows 32]
VHDW Component=None
Video Hardware=Not directly supported
```

App:

```ini
[Video]
Optimize=Driver

[QTWComplete]

[Sound 32]
DisableAutoRateAdjust=1
```

`QTIM32.DLL` contains the strings `QuickTime for Windows 32`, `VHDW Component`, `Video Hardware`, `Not directly supported`, and `QTW.INI`, so this is a real component-written setting, not an arbitrary difference. `QTW.QTW` and `RESULT.QTW` are identical and both say installation succeeded (`Success=99` and `Complete=1`).

`SYSINI.QTW` also differs: spike has `display=*vdd` and `midi=mmsystem.dll`/`wave=mmsystem.dll`; app has `display=*vdd,*vflatd` and lacks those two driver lines. The active `SYSTEM.INI` is identical between spike and app.

### `WININIT.INI`: the app has unapplied DirectX work

The app has `WINDOWS/WININIT.INI` (3,286 bytes, 53 rename entries). The spike has no such file; it has `WINDOWS/WININIT.BAK` (3,088 bytes, 49 entries), which is what Windows leaves after processing `WININIT.INI`.

The app's 53 source files all exist and their SHA-256 hashes match the corresponding final DLL/driver files in the spike (53/53). The four additional app lines repeat `cspman.dll`, `sb16.vxd`, `sb16snd.drv`, and `sbfm.drv` with `.002` sources. Microsoft's WININIT documentation permits repeated destination lines, so the duplicates are noted but are not asserted to be the bug.

The pending app entries include, among others:

```ini
C:\WINDOWS\SYSTEM\dsound.dll=C:\WINDOWS\SYSTEM\ACE165.TMP
C:\WINDOWS\SYSTEM\ddraw.dll=C:\WINDOWS\SYSTEM\ACE170.TMP
C:\WINDOWS\SYSTEM\dinput.dll=C:\WINDOWS\SYSTEM\ACE01C1.TMP
C:\WINDOWS\SYSTEM\sb16.vxd=C:\WINDOWS\SYSTEM\sb16.001
```

Thus the app image still has the old DirectX files and the new files under temporary names; the spike image has the replacements installed.

## Registry evidence

The following are targeted CREG key/value comparisons, not a claim that every registry byte is identical.

| key | spike C: | app C: |
| --- | --- | --- |
| `HKLM\SOFTWARE\Microsoft\Windows\CurrentVersion\Run` | MSN251, SystemTray, ActiveMovie File Extensions | same three, plus `LivingRoomPC=D:\DKCODE\MAHB.EXE` |
| `HKLM\SOFTWARE\Microsoft\Windows\CurrentVersion\Extensions` | `.txt`, `.bmp`, `.pcx`, `.mov`, `.pic` | only `.txt`, `.bmp`, `.pcx` |
| `HKLM\SOFTWARE\Classes\PlayerFrameClass\shell\open\command` | `C:\WINDOWS\PLAY32.EXE %1` | absent |
| `HKLM\SOFTWARE\Classes\ViewerFrameClass\shell\open\command` | `C:\WINDOWS\VIEW32.EXE %1` | absent |
| `HKLM\SOFTWARE\DK Multimedia\My Amazing Human Body\Directory` | `Data=D:\`; `Sampler=C:\PROGRA~1\DKMULT~1\MYAMAZ~1\SAMPLER\Sampler.exe` | same |
| `HKLM\SOFTWARE\DK Multimedia\My Amazing Human Body\1.00.0182` | `Path=C:\Program Files\DK Multimedia\My Amazing Human Body`; `Program=1`; `Data=0`; `Fonts=` | same |
| `HKLM\System\CurrentControlSet\Shutdown` | `SetupProgramRan=1` | `SetupProgramRan=2` |

The missing QuickTime shell commands and `.mov`/`.pic` values were also checked as raw CREG entries; they are not merely a parser artifact. Both `SYSTEM.DA0` files lack those later QuickTime additions, while spike `SYSTEM.DAT` has them.

The FAT timestamps provide a useful sequence (the guest clock, not host time):

| image | `SYSTEM.DA0` write | `SYSTEM.DAT` write | `QTW.INI` write | `WININIT` write |
| --- | --- | --- | --- | --- |
| spike | 1998-07-24 13:16:06 | 1998-07-24 15:58:58 | 1998-07-24 12:42:34 | `WININIT.BAK` 12:40:36 |
| app | 1998-07-24 16:44:52 | 1998-07-24 16:49:40 | 1998-07-24 16:48:22 | `WININIT.INI` 16:49:00 |

The spike has a later backup/current-hive sequence after Setup; the app's current hive is at the Setup endpoint and still has pending work.

## Where MAHB stores a new user

The executable contains `MAHBUser.dat`, `AddUser`, `LoginList`, `DeleteUserList`, `DeleteAllUsers`, `DeleteSpecifiedUser`, `OpenLoginStuff`, `Password`, and `SavePassword`. It also contains `Testing.ini`, `Software\`, `InstalledApp`, `Developer`, `\mmapp.ini`, `GetPrivateProfileIntA`, `GetPrivateProfileStringA`, `WritePrivateProfileStringA`, `CreateFileA`, and the registry API names.

The relevant disassembly is specific:

- At `0x42f379`, the string `MAHBUser.dat` is passed to the routine at `0x410b00`.
- That reaches the file wrapper at `0x410860` with mode `2`.
- The wrapper reaches `CreateFileA` at `0x471680` with the relative filename and read/write, open-always flags. A relative Windows filename is resolved against the process's current directory.
- No `SetCurrentDirectoryA` import was found, and the disk images do not record the process's current directory. Therefore the exact absolute location of `MAHBUser.dat` cannot be proved from these images alone; it is not justified to claim either `C:\WINDOWS` or `D:\DKCODE` as a proven location.
- No active or deleted `MAHBUser.dat`, `mmapp.ini`, `Testing.ini`, `DKERRORS.LOG`, login, or DK profile file was found on either C:. Raw image string hits for those names are in `MAHB.EXE` and `SAMPLER.EXE` (the shared DK code), not user data files. `USER.DAT` is Windows' registry hive, not MAHB's user database.

The DK registry keys above are installation metadata (`Path`, `Directory`, `Data`), not evidence of a saved child's name.

## MAHB.EXE difference

Both C: copies are 2,382,848 bytes but have different hashes:

| copy | SHA-256 |
| --- | --- |
| spike | `4b30c347f43c879851108d0960e58965cae4bbdf7f0148896b0aa482cfadbd06` |
| app | `da8354debc4dcdeef9162f874f3223b6191a8ed19676d2dc485af324c3b3cd09` |

`cmp` found exactly nine differing bytes, all at file offset `0x7e92c`:

```text
spike: 8b f0 83 fe 01 75 02 33 f6
app:   80 fb 44 75 02 b0 05 8b f0
```

That is precisely the ADR 0033 CD-check patch. The app's C: copy therefore contains the patched executable; the app also launches `D:\DKCODE\MAHB.EXE` through its Run key. This is an expected build difference, not evidence that the name prompt is failing because of an unpatched executable.

## Likeliest cause

**The app C: was captured before the post-Setup reboot/finalization that the spike C: completed.** This is the strongest concrete explanation for the different behavior:

1. The app still has `WININIT.INI` and old DirectX files; the spike has `WININIT.BAK` and the replacement files. All 53 pending app sources match the spike's final files.
2. The app lacks the QuickTime runtime video-hardware section and the later QuickTime shell/extension registry entries that the spike has. The spike's backup/current-hive timestamps show those additions occurring after its Setup endpoint.
3. MAHB dynamically loads `DSOUND.DLL` and `QTIM32.DLL`; the stored app image is still in the pre-replacement/pre-initialization state. If play does not complete finalization before MAHB initializes those components, this is consistent with an hourglass/stall. The exact hanging instruction was not dynamically isolated.
4. There is no evidence for a missing user directory or a full C:. Both images have ample free space, and no user file exists on either side to compare.

The nine-byte executable patch and the app-added Run value are real differences, but they do not by themselves explain why OK never completes.

## Smallest proposed fix

Change the preparation sequence so it **chooses “Yes, restart now” at Setup Complete, waits for the rebooted Windows desktop (including `WININIT.EXE` processing), and only then performs a clean shutdown and reads C:**. Do not simply append the missing `QTW.INI` section: that would leave the DirectX renames and registry finalization undone.

The intended shape in `DK_MAHB_PREPARE` is:

```ts
// Setup Complete: choose “Yes, I want to restart now”,
// not the current DOWN+ENTER choice of “No, I will restart later”.
{ op: 'desktop', timeoutMs: 300_000 },
{ op: 'settle', minMs: 5000, quietMs: 5000, maxMs: 120_000 },
{ op: 'shutdown' },
```

The current final `DOWN,ENTER` must be replaced by the dialog's Yes/restart choice. `ENTER` is the candidate default on this dialog, but that key was **not** verified in this static task and must be checked on the next live prepare; if it is not the default, use the measured Yes choice instead. The `desktop` wait is required before `shutdown`, or the export can again happen too early.

After the change, verify on C: that:

- `WINDOWS/WININIT.INI` is gone and `WINDOWS/WININIT.BAK` exists;
- the DirectX DLL/driver hashes match the spike's final files;
- `QTW.INI` has the `[QuickTime for Windows 32]` section and the QuickTime shell/extension registry entries are present;
- a fresh play session passes the name prompt and opens Contents.

If QuickTime still does not initialize after that reboot, the next small step is to run its own sample once during preparation (`C:\WINDOWS\PLAY32.EXE C:\WINDOWS\SAMPLE.MOV`) and close it before the clean shutdown. That is a fallback to test, not a substitute for applying `WININIT.INI`.

If the reboot does not change the result, test a launch with an explicit working directory matching the spike's manual `d:\dkcode\mahb.exe` invocation and look for `MAHBUser.dat` there. The app currently uses the registry Run key instead; do not infer that D: is read-only without that measurement.

## Confidence and limits

- **High:** the app image is pre-reboot/pre-finalization and the spike image has completed those steps. This follows from the pending INI, file hashes, and backup/current-hive evidence.
- **Medium:** this state is a plausible explanation for the post-OK stall. The exact API or instruction that remains blocked was not isolated without running the guest. Microsoft's startup order also puts `WININIT.INI` before the Run key, so the pending file alone cannot explain the observed timing.
- **Low:** the absolute path of `MAHBUser.dat`. The executable proves a relative `CreateFileA` target, but not the process working directory; a launch-working-directory difference remains an alternative to test.

## Checks and sources

- `node --experimental-strip-types ~/.cache/rl-work/dk-name-dialog/diff-images.mjs` — 1,400/1,505/1,543 active files, 51/62/62 directories, zero reader errors; complete manifests and comparisons were generated during analysis and scratch was removed after validation.
- `python3 ~/.cache/rl-work/dk-name-dialog/deleted-entries.py …` — deleted records scanned; no DK user file found.
- `cmp -l …/MAHB.EXE …/MAHB.EXE` — exactly nine bytes, at `0x7e92c`.
- Pending-source verification — 53/53 app `WININIT.INI` sources match the corresponding spike final files by SHA-256.
- `df -h /home` — 5.2 GB available at the final check, above the 4 GB stop floor.

Sources consulted for format/API behavior:

- Microsoft KB Q140570, WININIT rename processing and repeated destination lines: https://ftp.zx.net.nz/pub/archive/ftp.microsoft.com/MISC/KB/en-us/140/570.HTM
- Windows 9x CREG format specification: https://github.com/libyal/libcreg/blob/main/documentation/Windows%209x%20Registry%20File%20%28CREG%29%20format.asciidoc
- Apple QuickTime 2.1.2 installation/control-panel notes: https://leopard-adc.pepas.com/technotes/tn/tn1074.html
- Windows 9x startup order (`wininit.ini` before the Run keys): http://smallvoid.com/article/win9x-startup-order.html

## Reader follow-up

The repository's VFAT long-name assembly in `src/runtime/fat16.ts` reverses chunks when a long name has multiple records. The cached analysis reader corrected that locally. Short names, file contents, sizes, and hashes were not affected. This is a separate source bug to fix with a regression test; it was not edited here.

## Follow-up in the app, 2026-12-20 (orchestrator)

One live check of the working-directory idea: in a play session, MAHB.EXE was closed with ALT+F4 and started again from
Start ▸ Run as `D:\DKCODE\MAHB.EXE`, the way the 2026-12-11 spike started it. The title came back, "Click here to start"
and the centre tap reached Contents, but the tap on "Take me apart" (which landed on it: the cursor sat on the picture)
opened nothing within 12 s, so the name prompt was never reached and the run decides nothing. Neither hypothesis
(unapplied WININIT.INI work at capture time, or the launch's working directory) is confirmed or ruled out. Next: a prepare
that lets Setup restart Windows once before the drive is read back, then the same taps.

### Why the WININIT.INI lead is weaker than it looks (orchestrator, 2026-12-20)

DK_MAHB_PREPARE answers Setup's last page with "No, I will restart later" and shuts down, so the stored C: keeps
WININIT.INI. But every play session boots that C: from scratch, and Windows 95 processes WININIT.INI in real mode
before it loads, in memory, so every play session runs with the replaced DirectX files, just as the spike did after
its reboot. The rename work is repeated at each boot rather than missing. The QTW.INI `[Video]` section is also written by
QuickTime at run time, so the spike has it because it was saved after play, not because Setup differed.

What is left: the spike's sound settings match the app's (SB16 Vibra on IRQ 5, the MPU-401 removed: win95.ts and
WIN95_BASE_FIX_STEPS). Puzzle Bobble 2X hung in this runtime on a DirectSound status wait (docs/research/pb2-hang.md)
until its sound was turned off. A sound or voice line that DK plays after the name is accepted would hang in the
same way. That is the next thing to test: the name prompt with DirectSound's emulation forced in the registry, or
with the Sound Blaster removed from the conf.

## Resolution (2026-12-19)

The app bisect isolated the hang to the Sound Blaster IRQ mismatch:

1. Spike C: passed.
2. App-prepared C: hung (normal launch; after an in-session restart, so WININIT.INI was applied; started from Start ▸ Run; with the spike's QTW.INI).
3. App C: with the spike's registry hives passed.
4. The registry diff found the spike's SB16 drivers inactive (`MediaResources ... Active=0`), while the app had `Enum\Root\*PNPB003` (DETECTSB) as the active `MEDIA\0000`, with BootConfig IRQ 7, DMA 1/5 and I/O 220/388; the conf said `irq=5`.
5. App C: with `irq=7` passed.

**Cause:** the active Windows SB16 driver expected IRQ 7, but the emulated Sound Blaster was on IRQ 5. The wave buffer never finished, leaving the name prompt's hourglass stuck. The WININIT.INI lead was a red herring—the hang survived a restart that applied it—and the QuickTime QTW.INI difference was tested and was not the cause.

After the fix, OK closes the prompt, "Take me apart" opens, and "Show me" opens the Brain card. Evidence: `docs/screenshots/dk-win95/app-08-name-ok-hangs-irq5.png`, `docs/screenshots/dk-win95/app-09-name-ok-closes-irq7.png`, `docs/screenshots/dk-win95/app-10-take-me-apart-irq7.png`, and `docs/screenshots/dk-win95/app-11-show-me-brain-irq7.png`.

Sound audibility is not yet known because the headless harness has no speakers. A fresh install with the prepare on IRQ 7 passed too (removed and reinstalled from Add games in 460 s, no retry, stored conf `irq=7`): OK closed the prompt, "Take me apart" opened and "Beat the bomb" started its fuse (`docs/screenshots/dk-win95/app-12-fresh-install-name-ok-closes.png`, `app-13-fresh-install-beat-the-bomb.png`).
