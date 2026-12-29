# Smaller downloads (first part of P8.2)

Done on 2026-12-25, out of its turn, because the owner's connection is slow at times. Everything here is built and checked on the build host. It is not on the test server yet: the owner's phone test (G2) has to measure the program it was prepared with.

## What a visit downloads

MB as sent, counted at the server (`tools/web.sh t7 download`). Before: the site of 2026-12-25 on the test server. The times are the bytes at the line's full speed.

| First visit, until the menu | Before | Now |
|---|---|---|
| Program | 3.74 | 2.12 |
| Page and list of files | 0.54 | 0.55 |
| Game files | 81.2 | 6.65 |
| **Together** | **85.5** | **9.3** |
| at 10 Mbit/s | 68 s | 7 s |
| at 2 Mbit/s | 342 s | 37 s |

| | Before | Now |
|---|---|---|
| Music, from the first piece on | 2.3 | 2.3 |
| Comes while the player is in the menu or plays | nothing | 62.3 |
| Second visit | 0 | 0 |
| Update of the program | 3.8 | 2.1 |
| Site put up again, program unchanged | 3.8 | 0 |
| Update of one text | 20.6 | 1.2 |
| Update of one map | 19.5 | 2.1 |
| Player of the site before, first visit to this one | | 3.5 |

Over HTTPS browsers take brotli as well as gzip: 8.0 MB until the menu (6 s and 32 s), 53 MB afterwards, 0.8 MB for a text and 1.6 MB for a map.

Of the 85.5 MB before, the menu needs 9.3 as cut now, and the first mission 12 more (units and buildings, sounds, the tutorial). Three quarters were not needed for either: the campaigns' missions and pictures, the multiplayer maps, the single maps, and the letters of Asian languages.

Measured through a line of that speed, Chromium and Firefox: the menu is there after 10 to 12 s at 10 Mbit/s and 40 to 42 s at 2. A player who starts the tutorial at once waits another 12 s or 45 to 50 s, with a countdown on the page.

### Measured again on 2026-12-28

With the version that is live since 21:25 UTC (`d7997544d`), in Chromium, one run each:

| | 2026-12-25 | 2026-12-28 |
|---|---|---|
| First visit, until the menu | 9.3 MB | 9.4 MB: the menu's pack 4.7, program 2.2, text 0.7, campaigns 0.7, letters 0.6, list of files 0.45, page 0.15 |
| The same over HTTPS | 8.0 MB | 8.1 MB |
| The menu is there, at 10 and at 2 Mbit/s | 10 to 12 s, 40 to 42 s | 10 s, 40 s |
| From there into the first mission, at 10 and at 2 Mbit/s | 12 s, 45 to 50 s | 13 s, **74 s**; repaired since: 13 s, 49 s |
| Second visit | 0 | 0 |
| Player of the site of that morning, first visit to this one | | 2.75 MB |

- **The 74 s:** the music's next track, 6.5 MB, was fetched ten seconds after the first had begun, while the mission still waited for its files on the same line. It now waits until the two packs are here that every mission needs (`fetchNextTrack` in `web/worker/worker.ts`). Live since 2026-12-29, 02:23 UTC (`a58bcce08`).
- **Music and film may come before the menu is seen:** 2.3 MB each, the first track and the opening film. The menu does not wait for them.
- **Cutting the packs smaller again is not worth it.** Half of what the menu waits for is one pack with its pictures, and the program is a quarter.
- The check clicked into the opening films, which are younger than it, and so never came into a mission; it leaves them now.

## What was done

1. **The program** goes through `wasm-opt -O3`: 19.0 to 8.2 MB, 3.74 to 2.12 MB as sent (brotli 1.51). Its names, needed only for the trace of a crash, are a file of their own.
2. **Delivery.** Everything that shrinks is sent compressed. The browser unpacks it as it arrives, without holding both forms. Files that have not changed are recognised by their contents, not by their date.
3. **Small packs.** Five packs became 38. The menu waits for four. Twenty-seven come one after another while the game runs, those for the tutorials and the first missions first. If the game needs one that is not here yet, it waits for that one, and the page says how much is missing. The last seven hold the letters of Asian languages, 12 MB, and come only when the game asks for them: in one of those languages, or in the credits.
4. **Updates.** Packs are put together from the packs the player already has, so a new division of the files costs almost nothing.
5. **Interruptions.** A download that broke off goes on from where it was.

The details are in `../DESIGN.md` 1.5, 6.4 and 7.

## The game computes the same

The headless program built the same way, WebAssembly after `wasm-opt` against native:

| Comparison | Result |
|---|---|
| 66 made-up scripts (`tools/scripts.sh`) | the same |
| Six fixtures, an hour of the game each (`tools/fixtures.sh`) | the same at all 37 points |
| 411 scripted missions of the public maps repository (`tools/corpus.sh`) | 410 the same; the 411th is the known one (T4) |
| 493 script functions, and 3,451 calls with senseless arguments (`tools/scriptapi.sh`) | the same |

All of these ran on the final program, but for the 411 missions, which ran on a build made a few hours before the last changes. The two differ in 25 bytes, looked up one by one: one is the constant of the credits' scrolling label (below), the other 24 are digits in names the compiler makes from line numbers. All other bytes of all 10,163 functions are the same.

| Against the desktop game | Result |
|---|---|
| Four recordings of the official PC game (T5; the port on the release's source, built the same way) | the same seed at all 196 of its saves, native and WebAssembly; the last state the same, line by line |
| **The site's own program**, in Chromium and in Firefox: an hour each of Border Rivers, Crystalline Falls and Town Defence, saved every 3,000 ticks (`tools/web.sh t7 same`), replayed by the desktop build (`tools/replays.sh`) | the same seed at all 72 saves; the last state the same, line by line |

The second is new. The others run the simulation as a program of its own, built from the same source; this one is the very file the players get. Two things are left out of the state, which differ between any game and its replay: the result so far, and the messages shown to the player.

## Memory

MB above the empty browser, whole browser, line of 20 Mbit/s (`tools/web.sh t7 memory`):

| | Chromium before | Chromium now | Firefox before | Firefox now |
|---|---|---|---|---|
| Peak until the menu, first visit | 480 | 356 to 365 | 709 | 313 |
| In the menu, while the rest comes | 584 | 624 to 660 | 724 | 800 |
| Peak in the first mission | 819 | 921 to 989 | | |
| First mission, settled | 814 | 829 to 837 | 869 | 847 |
| Second visit, settled | 583 | 443 | 528 | 376 |

The start takes less than before, and so does every later visit. During the first visit the browser holds up to a fifth more for a while, because files arrive while the game runs; it is memory already given back that the browser has not cleared yet. On the owner's phone the first visit with this program ran the short speed test without trouble (2026-12-25, `T7.md` f).

**Looked at again (2026-12-25), whether the first mission of a first visit can do with less.** The same mission needs 898 MB at the most on a first visit and 679 on a second one, in Chromium; the game's own memory is 129 MB both times. Nearly all of the difference is in the process the game runs in: about 390 MB in the menu once everything has come, against 230 on a second visit. It is not the packs. Tried one at a time, none of these changes it by more than the measurements differ among themselves (10 to 20 MB): the packs loaded through one buffer that is used again, the packs not stored, the look through all maps left out. Told to clear away what nothing uses, the browser gives back 10 to 80 MB. So fewer or later packs would not help. The likely reason, not proven, is the browser's own work on the program: on a first visit it translates 8 MB of WebAssembly and keeps what it needed for that, later it takes the finished translation from its store. The site before the smaller downloads had the same gap (814 and 583). One thing was ours and is fixed: the buffer the packs are loaded into, 25 MB, was kept after the last one.

## Found on the way

- **The list of files was sent as it is, 1.48 MB instead of 0.45,** from the evening of 2026-12-27 on: `tools/release.sh site` threw its compressed copies away with the files of the commit before (`d99c3bc04`). Found on 2026-12-28 when a first visit was measured again: 10.4 MB until the menu. `tools/release.sh live` refuses a site without them now. Live again since 2026-12-28, 19:27 UTC (`ab6059f97`): 9.4 MB until the menu at the inner address, 8.1 at the outer one, counted in the server's log.
- **The credits showed no names** in the browser, on the live site too: a constant in our stand-in for Windows' units had the wrong sign. Fixed.
- **The menu stood still for two seconds** some time after the first start, while the game looked through all maps. In the browser it now does this a few milliseconds at a time.
- **Without a connection** the credits, a campaign's page or a mission could end the game when a file was still missing. The page now says that not everything could be downloaded, a mission that cannot start leads to the game's own error page, and once the connection is back it works.
- **Firefox could lose saved files on a busy machine.** It ends a long write to its storage early now and then; what was left over was not tried again. Found by the games in the table above: at first, in two of the three, most saves lacked files. The fault is as old as the storing of files. Writes are now short, repeated when they are cut off, and nothing is given up (`../DESIGN.md` 6.3).
- Firefox stands still for 10 s for every picture a check takes while the game waits for a file. Checks that measure time should not take any.

## Live

Since 2026-12-25, 11:10 UTC, before the owner's phone test, which now measures this program, its first download and its memory together. The site before it is kept (`tools/web.sh back`).

- **The big battle is not slower.** The same 200 ticks from the speed test's saved game, by the old and the new site's program in turns in one browser, the fastest of eight passes (`tools/web.sh t7 ticks`): Chromium 8.10 ms a tick before and 7.66 now, Firefox 6.99 and 6.45. The build host was too busy for the ordinary short bench to tell: from one run to the next the same program took 7 to 16 ms.
- **At both addresses**, with players who had been on the site before (Chromium at the inner address, Chromium and Firefox at the outer one) and with new ones: the menu, the tutorial, a second visit, `?own` and `?bench=short`, without an error. A new player's menu came after 4 s in Chromium and 10 s in Firefox. Whoever had the site before waits once for the browser to sort what it has into the new packs: 16 s with three of them at a time on the busy host.
- Not checked: a real phone, Safari.

```
KEEP=<dir> tools/build.sh web
BEFORE=<site before> WEB=<dir> tools/web.sh site <game folder> <site>
SITE=<site> tools/web.sh t7 download <out dir> [--mbit n] [--secure] [--hurry] chromium firefox
WITH=<site before> SITE=<site> tools/web.sh t7 download <out dir> --old chromium firefox
SITE=<site> tools/web.sh t7 memory|offline <out dir> chromium firefox
WITH=<site before> SITE=<site> tools/web.sh t7 ticks <out dir> chromium|firefox
```
