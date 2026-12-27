# Source and licences of the browser version

KaM Remake is free software under the **GNU Affero General Public License, version 3** ([LICENSE.txt](../../LICENSE.txt)). Whoever plays the browser version, alone or with others over a network, is entitled to the source of exactly the program they run. The line "Source code (AGPL)" in the main menu leads to it: to this repository, at the revision that site was built from. The revision also stands in the page itself (`<link rel="code-repository">`).

What belongs to it:

| Part | Source |
|---|---|
| the game, as WebAssembly | `src/`, built by `tools/build.sh web`; the PascalScript library is a submodule, whose revision this one names |
| the page around it | `web/`, put together by `tools/web.sh` |
| the site's server | `tests/bench/web/server.ts` |
| the relay and the game server for playing together | `services/`, `Utils/DedicatedServer/`, built by `tools/multiplayer.sh` |
| the compiler, with our patches to its runtime library | `docker/toolchain/` |

`tools/release.sh check <address> <dir>` asks a site which revision it is from, builds that one and compares every file made from source with what the site gives out.

Graphics, sounds, music, films, maps and texts of the game are not program code, and this page does not speak of them. They belong to their owners.

## Foreign code in the program

Everything here is in what a player's browser receives.

| Code | By | Licence | Where |
|---|---|---|---|
| [Free Pascal](https://www.freepascal.org/) runtime library and packages (among them generics, JSON, XML, images, zlib) | the Free Pascal development team and the authors named in each unit | LGPL 2 with an exception for linking (`COPYING.FPC`) | revision [`37918075`](https://gitlab.com/freepascal.org/fpc/source/-/tree/37918075fb773569af2d4e9fc1ddb99b0b411a48), changed by `docker/toolchain/patches/` |
| [TRegExpr](https://regex.sorokin.engineer/) (part of Free Pascal) | partial copyright (c) 2004 Andrey V. Sorokin | as Free Pascal's, or its own | as above, `packages/regexpr` |
| [RemObjects Pascal Script](https://github.com/remobjects/pascalscript), which runs the maps' scripts: this program is made using it | copyright (c) 2000-2014 Carlo Kok and RemObjects Software, LLC | [its own](https://github.com/remobjects/pascalscript/blob/master/LICENSE.md), free for any use | `src/ext/pascalscript_submodule`, changed by `src/web/patches/pascalscript/` |
| [VerySimpleXML](http://blog.spreendigital.de/2011/11/10/verysimplexml-a-lightweight-delphi-xml-reader-and-writer/) 1.1 | (c) 2012 Dennis D. Spreen | free with its notice, or MPL 1.1 | `src/ext/VerySimpleXML.pas` |
| address functions of [ICS](http://www.overbyte.be/) | François Piette | its own, free for any use | `src/ext/URLUtils.pas` |
| [heap.js](https://github.com/qiao/heap.js), rewritten in Pascal | Xueqiao Xu | MIT | `src/utils/algorithms/BinaryHeap.pas`, `BinaryHeapGen.pas` |
| a solver after [Noldorin's HungarianAlgorithm](http://noldorin.com/programming/HungarianAlgorithm.cs) | Alex Regueiro | MIT | `src/utils/algorithms/KM_Hungarian.pas` |
| the music's decoder, from [JSMpeg](https://github.com/phoboslab/jsmpeg), itself after [kjmp2](http://keyj.emphy.de/kjmp2/) | (c) 2017 Dominic Szablewski; Martin J. Fiedler | MIT | `web/shell/mp2.ts` |

A few short functions come from answers in public forums; each says from where.

## Foreign code in the servers

| Code | By | Licence | Where |
|---|---|---|---|
| [LNet](https://github.com/almindor/lnet), the game server's connections | Aleš Katona | LGPL 2 with an exception for linking | fetched by `tools/multiplayer.sh`, which names the revision |
| Free Pascal, as above, without our patches | | | `docker/toolchain/` |
| [websocket](https://github.com/coder/websocket) 1.8.13, the relay's connections | (c) 2023 Anmol Sethi | ISC | `services/relay/go.mod` |
| [Go](https://go.dev/) and its library | the Go authors | BSD, 3 clauses | `services/relay/Dockerfile` |
| [Node.js](https://nodejs.org/), which runs the site's server | its contributors | MIT, and those in its LICENSE | `docker/toolchain/Dockerfile` |

`src/ext/` holds more, for the desktop game: Overbyte ICS, FastMM, Virtual TreeView, BASS, ZPlay, OpenAL, dglOpenGL and others. None of that is in the browser version; each says in its own files under what licence it stands.
