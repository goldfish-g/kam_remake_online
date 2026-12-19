#!/bin/sh
# Builds and runs the T1 smoke tests in Docker (Docs/WebPort/PLAN.md, trial T1).
# Usage: tools/smoke.sh [toolchain image]
# The build context is piped in, so no host path is passed to the Docker daemon.
set -eu
cd "$(dirname "$0")/.."
OLD=$(docker images -q kmr-smoke:latest)
tar -c docker/smoke/Dockerfile tests/smoke web/wasi \
  | docker build ${1:+--build-arg TOOLCHAIN="$1"} -f docker/smoke/Dockerfile -t kmr-smoke:latest - >&2
NEW=$(docker images -q kmr-smoke:latest)
# Remove the image this script built last time; nothing else is touched
if [ -n "$OLD" ] && [ "$OLD" != "$NEW" ]; then docker rmi "$OLD" >/dev/null 2>&1 || true; fi
docker run --rm --memory "${MEM_LIMIT:-4g}" --memory-swap "${MEM_LIMIT:-4g}" kmr-smoke:latest
