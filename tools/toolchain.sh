#!/bin/sh
# Builds the toolchain image (Docs/WebPort/PLAN.md, trial T0).
# Usage: tools/toolchain.sh                         only the exception mode the port uses
#        WASM_MODES="exnref legacy bf" tools/toolchain.sh
# The build context is piped in, so no host path is passed to the Docker daemon.
set -eu
cd "$(dirname "$0")/.."
TAG=${TAG:-kmr-toolchain:fpc-37918075-r4}
tar -c docker/toolchain \
  | docker build ${NO_CACHE:+--no-cache} -f docker/toolchain/Dockerfile \
      --build-arg WASM_MODES="${WASM_MODES:-exnref}" -t "$TAG" -
echo "built $TAG"
