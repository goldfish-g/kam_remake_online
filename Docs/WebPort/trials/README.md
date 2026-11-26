# Trial reports

One file per trial or gate of `../PLAN.md`. A report records what was run, the numbers, the verdict, and any decision it changed.

| Trial | Status | Report |
|---|---|---|
| T0 Toolchain image and inputs | Toolchain part passed; game data not yet supplied | [T0.md](T0.md) |
| T1 Language and runtime smoke test | Passed: Node; Edge and Firefox by hand; Chromium, Firefox and WebKit headless | [T1.md](T1.md) |
| T2 to T8 | Not started | |

**Gate G0** (does the toolchain work on the features this code needs?): **passed** on 2026-11-26, with three local patches to the runtime and a list of known differences (T1.md). Results were identical in Node and in Chromium, Firefox and WebKit.

## Where measurements were taken

Everything so far ran in Docker on the build host: AMD Ryzen 7 3700X (8 cores, 16 threads), 31 GB of memory, Node 26.13.1 (V8 14.6). This is a desktop processor, not the reference laptop the plan asks for. The pass criteria that depend on a reference machine (T3, T7f) still need one named.

## How to rerun

```
tools/toolchain.sh                                   # toolchain image, exception mode the port uses
WASM_MODES="exnref legacy bf" tools/toolchain.sh     # all three modes, as T1 compared them
tools/smoke.sh                                       # compile and run the T1 tests in Node; prints one line per result
tools/browsers.sh <dir>                              # the same tests headless in Chromium, Firefox and WebKit; reports into <dir>
```

Both scripts pipe the build context into `docker build`, so no host path is passed to the Docker daemon.
