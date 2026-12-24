# Runs the T1 smoke page headless in Chromium, Firefox and WebKit (Playwright).
# WebKit stands in for Safari. Needs the kmr-smoke image for the compiled page.
#
#   tools/browsers.sh
ARG SMOKE=kmr-smoke:latest
ARG PLAYWRIGHT_VERSION=1.65.1
FROM ${SMOKE} AS smoke

FROM mcr.microsoft.com/playwright:v1.65.1-noble
ARG PLAYWRIGHT_VERSION=1.65.1
WORKDIR /e2e
RUN npm init -y >/dev/null && npm install --no-audit --no-fund playwright@${PLAYWRIGHT_VERSION} >/dev/null
# A sound server with a silent device, so that browsers play for real and tests can record what they
# play (flows with "record", tests/web/check.mjs; work package P6.2). xdotool and a window manager press
# real keys in real browser windows (trial T7 items a and b)
RUN apt-get update >/dev/null && apt-get install -y --no-install-recommends pulseaudio pulseaudio-utils xdotool openbox xz-utils >/dev/null && rm -rf /var/lib/apt/lists/*
# Mozilla's own Firefox: Playwright's keeps every tab awake and visible, so it cannot show what a
# hidden page does (T7 item a)
ARG FIREFOX_VERSION=162.0.2
RUN curl -fsSL "https://releases.mozilla.org/pub/firefox/releases/${FIREFOX_VERSION}/linux-x86_64/en-US/firefox-${FIREFOX_VERSION}.tar.xz" | tar -xJ -C /opt
COPY --from=smoke /work/out/web /web
COPY tests/smoke/browsers/run-browsers.mjs /e2e/run-browsers.mjs
CMD ["node", "/e2e/run-browsers.mjs", "/web", "/out", "3584"]
