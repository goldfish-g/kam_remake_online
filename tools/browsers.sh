#!/bin/sh
# Runs the T1 smoke page in headless Chromium, Firefox and WebKit, and copies the
# reports to the directory given (default: tests/smoke/browsers/reports, ignored by git).
# Builds kmr-smoke first if it is missing. No host path reaches the Docker daemon: the context is piped in
# and results come back with docker cp.
set -eu
cd "$(dirname "$0")/.."
OUT=${1:-tests/smoke/browsers/reports}
docker image inspect kmr-smoke:latest >/dev/null 2>&1 || tools/smoke.sh >/dev/null
OLD=$(docker images -q kmr-browsers:latest)
tar -c --exclude=tests/smoke/browsers/reports docker/browsers/Dockerfile tests/smoke/browsers \
  | docker build -f docker/browsers/Dockerfile -t kmr-browsers:latest - >&2
NEW=$(docker images -q kmr-browsers:latest)
if [ -n "$OLD" ] && [ "$OLD" != "$NEW" ]; then docker rmi "$OLD" >/dev/null 2>&1 || true; fi
docker rm -f kmr-browsers-run >/dev/null 2>&1 || true
# shared memory for the browsers without sharing the host's IPC namespace
rc=0
docker run --name kmr-browsers-run --init --shm-size=2g --memory "${MEM_LIMIT:-6g}" --memory-swap "${MEM_LIMIT:-6g}" kmr-browsers:latest || rc=$?
mkdir -p "$OUT"
docker cp kmr-browsers-run:/out/. "$OUT/" || true
docker rm kmr-browsers-run >/dev/null
exit $rc
