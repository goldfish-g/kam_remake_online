# Toolchain image for the KaM Remake web port (Docs/WebPort/PLAN.md, trial T0).
#
# The context is piped in (it carries the patches), so no host path is involved:
#   tools/toolchain.sh            (or: WASM_MODES="exnref legacy bf" tools/toolchain.sh)
#
# Contents
#   /opt/fpc              Free Pascal trunk at FPC_COMMIT, native x86_64-linux
#   /opt/fpcwasm/<mode>   cross compiler and units for wasm32-wasip1, one tree per
#                         exception mode in WASM_MODES: exnref (-CTwasmexceptions,
#                         the mode the port uses), legacy, bf
#   /src/fpc              compiler and runtime sources (kept for debugging)
#   fpc-native, fpc-wasm  wrappers that select the right compiler and unit path
#   node, wasm-opt        to run and post-process modules
FROM debian:bookworm-slim

ARG FPC_COMMIT=37918075fb773569af2d4e9fc1ddb99b0b411a48
ARG JOBS=4
ARG NODE_VERSION=26.13.1
ARG BINARYEN_VERSION=133
ENV DEBIAN_FRONTEND=noninteractive

# fp-compiler is Free Pascal 3.2.2, the starting compiler trunk requires
RUN apt-get update \
 && apt-get install -y --no-install-recommends \
      ca-certificates curl xz-utils make binutils gcc libc6-dev fp-compiler \
 && rm -rf /var/lib/apt/lists/*

RUN mkdir -p /src/fpc \
 && curl -fsSL "https://gitlab.com/freepascal.org/fpc/source/-/archive/${FPC_COMMIT}/source-${FPC_COMMIT}.tar.gz" \
  | tar -xz -C /src/fpc --strip-components=1

# Native compiler, runtime library and packages
RUN cd /src/fpc \
 && make all -j${JOBS} FPMAKEOPT="-T ${JOBS}" \
 && make install INSTALL_PREFIX=/opt/fpc \
 && ls -l /opt/fpc/lib/fpc/*/ppcx64

# Local patches to the WebAssembly runtime. Each file says what it fixes and why.
RUN apt-get update \
 && apt-get install -y --no-install-recommends patch \
 && rm -rf /var/lib/apt/lists/*
COPY docker/toolchain/patches /src/fpc-patches
RUN cd /src/fpc \
 && for p in /src/fpc-patches/*.patch; do echo "applying $p"; patch -p1 < "$p" || exit 1; done

# Cross compiler and units for wasm32-wasip1, once per exception mode
ARG WASM_MODES="exnref"
RUN cd /src/fpc \
 && PPNATIVE=$(ls /opt/fpc/lib/fpc/*/ppcx64) \
 && for mode in $WASM_MODES; do \
      case "$mode" in \
        exnref) CT=wasmexceptions;; \
        legacy) CT=legacyexceptions;; \
        bf)     CT=bfexceptions;; \
        *) echo "unknown mode $mode" >&2; exit 1;; \
      esac; \
      make clean all OS_TARGET=wasip1 CPU_TARGET=wasm32 BINUTILSPREFIX= PP=$PPNATIVE \
        CROSSOPT="-CT$CT" -j${JOBS} FPMAKEOPT="-T ${JOBS}" || exit 1; \
      make crossinstall OS_TARGET=wasip1 CPU_TARGET=wasm32 BINUTILSPREFIX= PP=$PPNATIVE \
        CROSSOPT="-CT$CT" INSTALL_PREFIX=/opt/fpcwasm/$mode || exit 1; \
      ls -l /opt/fpcwasm/$mode/lib/fpc/*/ppcrosswasm32; \
    done

RUN mkdir -p /opt/node /opt/binaryen \
 && curl -fsSL "https://nodejs.org/dist/v${NODE_VERSION}/node-v${NODE_VERSION}-linux-x64.tar.xz" \
  | tar -xJ -C /opt/node --strip-components=1 \
 && curl -fsSL "https://github.com/WebAssembly/binaryen/releases/download/version_${BINARYEN_VERSION}/binaryen-version_${BINARYEN_VERSION}-x86_64-linux.tar.gz" \
  | tar -xz -C /opt/binaryen --strip-components=1
ENV PATH=/opt/node/bin:/opt/binaryen/bin:/usr/local/bin:/usr/bin:/bin

# fpc-native [options] file         compile for x86_64-linux
# fpc-wasm <mode> [options] file    compile for wasm32-wasip1; mode = exnref | legacy | bf | none
RUN printf '%s\n' '#!/bin/sh' \
      'V=$(dirname /opt/fpc/lib/fpc/*/ppcx64)' \
      'exec "$V/ppcx64" -n "-Fu$V/units/x86_64-linux/*" "$@"' > /usr/local/bin/fpc-native \
 && printf '%s\n' '#!/bin/sh' \
      'MODE="$1"; shift' \
      'case "$MODE" in' \
      '  exnref) CT=wasmexceptions;;' \
      '  legacy) CT=legacyexceptions;;' \
      '  bf)     CT=bfexceptions;;' \
      '  none)   CT=noexceptions;;' \
      '  *) echo "usage: fpc-wasm exnref|legacy|bf|none [options] file" >&2; exit 2;;' \
      'esac' \
      'V=$(dirname /opt/fpcwasm/$MODE/lib/fpc/*/ppcrosswasm32)' \
      'exec "$V/ppcrosswasm32" -n -Twasip1 "-CT$CT" "-Fu$V/units/wasm32-wasip1/*" "$@"' > /usr/local/bin/fpc-wasm \
 && chmod +x /usr/local/bin/fpc-native /usr/local/bin/fpc-wasm

# T0 check: the same hello-world built and run natively and as WebAssembly in Node
RUN mkdir -p /tmp/hello && cd /tmp/hello \
 && printf '%s\n' 'program hello;' 'begin' \
      "  WriteLn('hello from ', {\$I %FPCTARGETCPU%}, '-', {\$I %FPCTARGETOS%}, ', fpc ', {\$I %FPCVERSION%}, ' built ', {\$I %FPCDATE%});" \
      'end.' > hello.pas \
 && mkdir -p native wasm && fpc-native -FEnative hello.pas \
 && ./native/hello \
 && fpc-wasm exnref -FEwasm hello.pas \
 && printf '%s\n' \
      "const { WASI } = require('node:wasi'); const fs = require('fs');" \
      "const wasi = new WASI({ version: 'preview1', args: ['hello'], env: {} });" \
      "const mod = new WebAssembly.Module(fs.readFileSync('wasm/hello.wasm'));" \
      "console.log('imports:', WebAssembly.Module.imports(mod).map(i => i.module + '.' + i.name).join(' '));" \
      "console.log('exports:', WebAssembly.Module.exports(mod).map(e => e.name).join(' '));" \
      "wasi.start(new WebAssembly.Instance(mod, wasi.getImportObject()));" > run.js \
 && node --no-warnings run.js \
 && ls -l wasm/hello.wasm && node --version && wasm-opt --version
