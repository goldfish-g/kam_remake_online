# Browsers: the oldest that will do, and Edge (P8.1)

Which versions the game needs, worked out from what it uses and then tried with those very versions and with the last ones before them. An iPhone is not part of this (`T8.md`, finding 9).

## What sets the limit

From MDN's compatibility data, read 2026-12-28:

| The game uses | Chrome | Edge | Firefox | Safari, also on iOS | Samsung Internet |
|---|---|---|---|---|---|
| **WebAssembly's exceptions, the final form** (`exnref`; `../PLAN.md`, D5) | **137** | **137** | **131** | **18.4** | **30** |
| WebGL 2 in a worker | 69 | 79 | 105 | 17 | |
| Workers from modules | 80 | 80 | 114 | 15 | 13 |
| Unpacking a zip in the page (`deflate-raw`) | 103 | 103 | 113 | 16.4 | 20 |
| The newest call of the language (`toReversed`) | 110 | 110 | 115 | 16 | |

The first line decides alone. What else the game uses it does without where it is missing: the lock that keeps a phone's screen on, the one of the Escape key.

The versions of the first line came out in May 2025 (Chrome, Edge), October 2024 (Firefox) and March 2025 (Safari).

## What was tried

On the site that is live since 2026-12-28 (`d84338049`), with those very versions (`docker/browsers/versions.Dockerfile`):

| | Too old: the short line | The oldest that will do | Today's |
|---|---|---|---|
| Chrome | 136.0.7103: shown | 137.0.7151: all checks | all checks, 2026-12-26 to 28 |
| Edge | 136.0.3240: shown | 137.0.3296: starts, plays, saves, and has it all on the next visit | 159.0.4402: all checks |
| Firefox | 130.0: shown | 131.0: all checks | all checks, 2026-12-26 to 28 |
| Safari's engine | WebKit 18.0: shown | WebKit 18.4: start, sound and storage at the size of an iPhone and an iPad, the phone's controls, a game against Chromium | the same and more (`T8.md`, finding 9) |

- **The line** is "This browser is too old for the game.", on an iPhone with "It needs iOS 18.4." after it. It was there before (`index.html`). Nothing of the game is downloaded then.
- **The checks:** what a player chooses, keeps and finds again on the next visit (`again.mjs`); a campaign mission, a skirmish to its end and its replay (`accept.mjs`); a map made in the editor (`maped.mjs`); saves, campaigns and music in and out by file (`transfer.mjs`); every setting (`settings.mjs`); the game without a connection, with a server in trouble and over an update of the site (`away.mjs`); the phone's controls, but not in Firefox (`fingers.mjs`); and a game of two (`multi.mjs`).
- **WebKit here is not Safari.** On Linux it has no WebGL in a worker, so the game's worker runs in the page there (`inframe.mjs`). And its versions are named after the Safari they lead to: the one called 18.2 has the exceptions already, Apple's 18.2 has not. So 18.4 is Apple's word, not a measurement, and an iPhone or a Mac is still to be tried.
- **Edge is Chromium:** the page asks for a browser's name only to know Firefox (`worker.ts`). What Edge does by itself, such as putting tabs to sleep, was not looked at, nor the speed on a real screen.
- **Nothing of the game was changed** for an older browser: what failed at first were the checks, by a file that was missing, by what an old Playwright can not do, or by looking too early. Two points failed once, on a busy machine, and were then repeated twenty times each, in the old browser and in today's:
  - **The question before a campaign is removed** (Firefox 131) came 20 times of 20 in both, after 10 to 283 ms. The check had looked once, after 0.8 s; the question came later than that, and the check now waits for it.
  - **A finger moves the map while soldiers are chosen** (Chrome 137) failed in 3 of 21 pulls in both: the soldiers were turned round instead, as if the finger was held. Mostly it was: the check's finger waited after each step until the browser had answered, which a real one does not. Since it no longer waits, 20 of 20 pulls are right in today's Chrome, also in the version that was live, and in Chrome 137 (tried there with the repair below). What remained was a weakness of the page itself, which no player has reported: when it stands still for more than a third of a second just after the finger has come down, the game took a finger that had moved for a held one, six times of six. Repaired (`DESIGN.md` 10), live since 2026-12-28, 21:25 UTC (`d7997544d`).

## What support for older ones would take

Not built. The game would need a second program, compiled with the older form of WebAssembly's exceptions, which every browser since 2021 to 2022 knows (Chrome and Edge 95, Firefox 100, Safari 15.2), and the page would choose between the two.

- **To build:** the compiler's image with a second mode (it has one switch for it, `trials/T1.md`), every release with two programs, and the check of a release for both.
- **To try:** all comparisons with the native build for the second program as well, now and at every merge with upstream. Its speed is unknown.
- **Won by it:** the other lines of the table set the limit then: about Chrome and Edge 110, Firefox 115, Safari and iOS 17. Those are browsers of 2023 to early 2025.
- **How long it would last:** the older form is on its way out. Firefox already calls it deprecated.

A device that can not get a newer browser is the only one it would help: an iPhone that stays at iOS 17 or a Mac at an old system. All others update by themselves.
