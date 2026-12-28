# Heavy scripts: where a tick's time goes, and what can be done about it

Work package P6.13 (2026-12-25): measuring, a proposal, and what came of it.

**Decided by the owner on 2026-12-25: way A is built.** The browser version may run map scripts by a faster route, with the same results. This replaces the part of the decision of 2026-12-19 ([T3.md](T3.md)) that script handling does not change. No map script is changed, and the bar of 55 frames a second in the big battle on the phone stays. The direct calls and the short path go into the browser version only; the PC build keeps the interpreter as it is and so stays an independent reference.

The owner's limits: the phone must reach 55 frames a second in the big battle too; the remedy belongs in the game and must work for any map; no map's script is changed and no map is treated specially; scripts give exactly the same results.

## Where the time goes

Crystalline Falls after an hour of play (the save of T7f's big battle), headless WebAssembly build in Node on the build host, which was shared. In every tick the script makes 6,350 calls into the game (for about 1,060 units and 475 houses) and the interpreter executes 115,000 instructions.

| Part of a tick | Share |
|---|---|
| The game itself, without the script | 12% |
| Finding a unit or house by its number, by walking through the lists | 20% |
| The useful work of the functions the script calls | 4% |
| Carrying a call from the script to the game | 31% |
| The interpreter itself | 33% |

- **Finding by number.** `States.UnitType(id)` and its relatives walk through the units of all players until one has that number. A cache holds the last 16.
- **Carrying a call.** Every call copies the function's description as a string, makes a list, allocates a record per argument and goes through Free Pascal's general function call manager.
- **The interpreter.** About 60 ns an instruction. Each one goes through code for every type there is, with error handling and temporaries that plain numbers never need.

## As built

Three steps, each a commit of its own, so that one can be taken back without the others:

1. **An index** (`src/common/KM_Entity.pas`): units, houses and groups are found by their number through a hash table that is made again when a list has changed. In every build.
2. **Direct calls** (`src/web/patches/pascalscript/0008-wasm-direct-calls.patch`), in the browser version only. The arguments go from the script's stack straight to the function, through a typed pointer. More than the trial covered: texts, lists, points and other records, sets, open arrays and var parameters are included, and so are results of all these kinds. Left to the general way are calls with a decimal argument, which are few and short, and those with more than eight arguments.
3. **The short path** (`0009-wasm-short-path.patch`), in the browser version only. `FastRun` does assignments, comparisons, sums, jumps, own calls, and pushing and popping, as long as they work on whole numbers, among them fields of records and elements of lists. In front of the first instruction that is anything else, or that would fail, it stops, and the interpreter does that one as ever. So there is one place for errors, and it is the old one.

The big battle again (the same save, 200 ticks, five rounds in turns), the machine still shared:

| Build | Tick, best round | Middle round |
|---|---|---|
| Before | 16.5 ms | 18.7 ms |
| 1. Index | 13.3 ms | 13.6 ms |
| 2. Direct calls | 8.1 ms | 9.4 ms |
| 3. Short path | 6.3 ms | 6.4 ms |

In Chromium, by the page's own short speed test without drawing, before and after side by side: the step of the big battle 22.3 and 9.0 ms (95th percentile 27.5 and 11.5 ms), 59.1 and 60.0 frames a second. The ordinary mission's step went from 3.6 to 3.1 ms. The made-up scripts, middle of three: `calls` 5.6 and 2.4 ms, `calc` 21.7 and 9.9 ms, `text` 3.7 and 2.5 ms; the last one did not gain in the trial. An hour of Crystalline Falls takes the browser build 222 s in Node on this machine, and the native build 442 to 485 s, with other work going on at the same time.

What the phone makes of it is for the phone to say.

## What a trial build gained

Three changes, one after the other, in a copy of the source that is not in this repository. Same save, 200 ticks, five rounds in turns, middle value:

| Build | Tick | Against today |
|---|---|---|
| Today | 16.8 ms | |
| 1. Units and houses are found through an index, made again when a list has changed | 13.5 ms | -20% |
| 2. Also: calls whose arguments and results are plain numbers go straight to the function | 8.5 ms | -50% |
| 3. Also: a short path for the common instructions on plain numbers. Everything else, every error included, is left to the interpreter as it is | 6.4 ms | -62% |

Compiling with `-O3` adds nothing to that.

Other scripts, today against the trial build. The three made-up ones are `calls`, `calc` and `text` in `tests/scripts`; they ran on the map Border Rivers.

| Script | Today | Trial |
|---|---|---|
| Made up: 20 common calls for every unit, house and group | 5.4 ms | 2.2 ms |
| Made up: only calculation (loops, arrays, records, own functions) | 20.4 ms | 8.9 ms |
| Made up: calls with texts, points and sets | 3.5 ms | 3.3 ms |
| Castle Defenders | 3.7 ms | 3.1 ms |
| The Maze | 4.8 ms | 4.1 ms |
| CiW 1x1, Hammerheart, Home of Once Brave, No Escape, An Age-Old Rivalry, Isles of Sydrian, Leather Wars, Town Defence | 0.1 to 3.6 ms | about the same (between 8% less and 7% more, which is the noise of the shared machine) |

Calls with texts, points and sets still take the old way in the trial. They can get the direct one too, since they also travel as addresses.

**The results are the same.** Seed and save CRC were identical at every check point in all these runs, among them one with a script that raises an error in every tick. These were short runs (200 to 1,500 ticks); the full check is below.

## A second kind of heavy script, and the fix that is built

Furious Warriors writes its scoreboard once a second: every tenth tick took 40 to 50 ms on the build host, the others 0.14 ms. The script adds the text in many small parts, and for each part the game took the whole text apart letter by letter and laid it out three times.

- `TKMTextLibraryMulti.DoParseTextMarkup` now copies the text between two tags in one piece.
- `TKMGamePlayInterface.SetScriptedOverlay` sets word wrap and font only when they change.

Those ticks now take 14 ms. The new function gave the same text as the old one for 1,000,000 random texts. Town Defence and An Age-Old Rivalry are identical natively and in WebAssembly at all 19 check points of 18,000 ticks. Four pictures with script text on the screen are the same file as before.

## The ways, compared

| | Expected gain | Risk | Cost |
|---|---|---|---|
| **A. Make the tick cheaper** (the three changes) | Big battle: 2.6 times less time per tick, measured. Works on every device and saves battery | Low for the index. Medium for the direct calls and the short path: a mistake there would change a game. It would show in the comparisons below | Medium. The code stays small, but it is a patch to the interpreter that has to be kept |
| **B. Spread a long tick over several pictures** | Would even out ticks up to an estimated 60 ms at normal speed. Saves no work. Not measured | High. The game would be drawn while a tick is half done, and saves, commands and network messages would have to wait for its end. Only the script's part at the start of a tick can be split; events in the middle of it cannot | High |
| **C. Keep the processor busy**, only on maps with long ticks | The phone's big battle ran at 60.0 frames a second with it | None for the game. Does nothing for a tick that is long even at full speed | Low to build, but it costs battery all the time |

**Recommendation: A.** Then the short speed test on the phone. C only if that still falls short, B only for a map that needs it after both.

**What it meant for the decision of 2026-12-19.** The owner had decided that parity with the PC is enough and that the way scripts are handled does not change; T3 named cheaper calls and lighter interpreter frames as not pursued. A changes that: scripts do exactly the same, but the game runs them differently inside. The owner agreed (above).

## How it would be checked

1. All 411 scripted missions of the public maps repository, 6,000 ticks each, native against WebAssembly (`tools/corpus.sh`).
2. The six fixtures for a full hour, and the replay of the official PC game of T5.
3. Every script function, once with sensible arguments and seven times with arguments that make no sense (`tools/scriptapi.sh`, T4).
4. Made-up scripts (`tools/scripts.sh`): the three above, one that makes every kind of error inside and outside of `try`, one that must not compile, and 60 random ones. Each logs what it computes, and its variables are part of the compared saves.
5. The short speed test on the phone.

Points 1 to 4 were ready before the change (2026-12-25). Tried first on today's build, they found four faults that had nothing to do with speed, two of which ended the game in the browser ([T4.md](T4.md), findings 9 to 12). Three are fixed; the fourth is how the script engine works, on the PC too, and stays.

**The index has been through them** against the native build without it, before it went into the game (2026-12-25): 410 of the 411 missions are identical (the 411th is T4's finding 7), and so are the six fixtures over a full hour, all script functions and all 65 made-up scripts. It is in every build, the PC one too: it finds what the walk found, and only its speed differs.

**The finished route has been through them as well (2026-12-25), before it went live.** Everything against the native build without any of the three steps:

| Check | Result |
|---|---|
| All 411 scripted missions, 6,000 ticks | 410 identical; the 411th is T4's finding 7, as before |
| The six fixtures, a full hour | All identical, the text dumps of the last tick included |
| Official PC games (T5), replayed on the release's source with today's port | An Age-Old Rivalry, Crystalline Falls, and the multiplayer games Cross and Canyon: the same seed at all 197 official autosaves, natively and as WebAssembly |
| Every script function, once with sense and 3,451 calls without | Same results, same warnings, same game |
| 66 made-up scripts, 60 of them random | All the same |
| A list resized while a value is written into it (`resized`), against the browser build before | The same. The value goes where it went; when something else has taken that memory by then, what it hits is chance on every build (T4, finding 12) |
| A game saved in the browser with the build before | Loads and plays on |

The checks found one difference that was there before and had nothing to do with the route: what a function leaves unset in a record (T4, finding 13), now as on the PC.

Two of these runs cannot be compared by their save CRC across runs: a save holds the paths of included script files, and each mission ran in a folder with a random name (it has one name since 2026-12-28). Within a run both builds have the same folder. The seeds agree across runs. The scripts of 70 of the missions did not run here (`T4.md`, finding 14).

## How heavy a script may be

An estimate, to be replaced by the phone's own numbers. The phone kept 60 frames a second with ticks of 14 ms and fell to 53 with 31 ms and 46 with 45 ms, so 55 lies near 26 ms. In the big battle its ticks took 1.8 to 2.7 times as long as on the build host.

| | Limit, compared with the script of Crystalline Falls after an hour |
|---|---|
| Today | about 0.5 to 0.8 times as heavy |
| With A | about 1.8 to 2.8 times: some 11,000 to 18,000 calls and 200,000 to 320,000 instructions in every tick |

The phone may lower its clock further when there is less to do, which would eat part of the gain. Only the phone can tell.

## How to rerun

The heavy save is made as described in T7 f. The made-up scripts: `NATIVE=<dir> WASM=<dir> TIMING=1 tools/scripts.sh <game folder> <out dir> calls calc text` prints the mean tick of both builds. The path of any other `.script` file can stand in place of a name. Profile: `node --cpu-prof web/wasi/node-run.ts ... HeadlessSim.wasm -- --save <name> --ticks 600`; the shares are the samples below `PlayGameTick`, grouped by the innermost of these functions on the stack.
