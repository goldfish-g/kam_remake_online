# Stand-in units

Units with the same names as Lazarus (LCL, LazUtils) and other third-party units the game
uses. The web build puts this folder first on the unit path, so game files that use them
compile unchanged (`Docs/WebPort/DESIGN.md` section 2).

Each unit provides only what the game references, and says so at its top. When the
compiler reports a missing identifier in one of them, add that identifier here; do not
change the game file.

`wasm/` holds stand-ins that only WebAssembly builds use: Free Pascal's Unix runtime units
(`unix`, `baseunix`, `UnixUtil`, `cthreads`) and `FPTimer`, which WASI lacks. The web build
defines `UNIX`, so the game takes its Unix branches and names these units. Native builds use the
real ones, so this folder is on the unit path for WebAssembly only.
