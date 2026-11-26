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
COPY --from=smoke /work/out/web /web
COPY tests/smoke/browsers/run-browsers.mjs /e2e/run-browsers.mjs
CMD ["node", "/e2e/run-browsers.mjs", "/web", "/out", "3584"]
