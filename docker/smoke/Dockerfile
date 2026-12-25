# Builds and runs the T1 smoke tests (Docs/WebPort/PLAN.md, trial T1).
# The context is piped in, so no host path is involved:
#
#   tar -c docker/smoke/Dockerfile tests/smoke web/wasi \
#     | docker build -f docker/smoke/Dockerfile -t kmr-smoke -
#   docker run --rm kmr-smoke
ARG TOOLCHAIN=kmr-toolchain:fpc-37918075-r5
FROM ${TOOLCHAIN}
WORKDIR /work
# libffi backs Rtti.Invoke in the native comparison build only
RUN apt-get update && apt-get install -y --no-install-recommends libffi-dev && rm -rf /var/lib/apt/lists/*
COPY tests/smoke tests/smoke
COPY web/wasi web/wasi
RUN sh tests/smoke/build.sh && sh tests/smoke/build-web.sh
CMD ["sh", "/work/tests/smoke/run.sh"]
