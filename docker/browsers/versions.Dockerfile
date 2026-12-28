# Other versions of the browsers than those of kmr-browsers, for the checks of tests/web/t7 (work package P8.1,
# Docs/WebPort/trials/browsers.md). tools/web.sh takes the image by its name in BROWSERS_IMAGE.
#
#   docker build --build-arg PLAYWRIGHT=1.48.0 --build-arg ENGINE=firefox-1465 \
#     --build-arg CHROME=137.0.7151.119 -t kmr-browsers:oldest - < docker/browsers/versions.Dockerfile
#
# PLAYWRIGHT with ENGINE brings the Firefox or the WebKit of that Playwright, with the number that its browsers.json has
# for it. It is unpacked here, as old Playwrights stand still over that in today's Node. CHROME is a version of "Chrome for
# Testing", EDGE one of Microsoft's packages; either is what the checks then start as "chromium".
FROM kmr-browsers:latest
ARG PLAYWRIGHT=
ARG ENGINE=
RUN apt-get update >/dev/null && apt-get install -y --no-install-recommends unzip >/dev/null && rm -rf /var/lib/apt/lists/*
RUN [ -z "$PLAYWRIGHT" ] || { npm install --no-audit --no-fund playwright@$PLAYWRIGHT >/dev/null && npx playwright install-deps ${ENGINE%-*} >/dev/null && rm -rf /var/lib/apt/lists/* \
  && curl -fsSLo /tmp/e.zip "https://cdn.playwright.dev/dbazure/download/playwright/builds/${ENGINE%-*}/${ENGINE#*-}/${ENGINE%-*}-ubuntu-24.04.zip" \
  && mkdir /ms-playwright/$ENGINE && unzip -q /tmp/e.zip -d /ms-playwright/$ENGINE && touch /ms-playwright/$ENGINE/INSTALLATION_COMPLETE && rm /tmp/e.zip; }
ARG CHROME=
RUN [ -z "$CHROME" ] || { cd /opt && curl -fsSLo c.zip "https://storage.googleapis.com/chrome-for-testing-public/$CHROME/linux64/chrome-linux64.zip" \
  && unzip -q c.zip && rm c.zip && ln -s /opt/chrome-linux64/chrome /opt/chromium-other; }
ARG EDGE=
RUN [ -z "$EDGE" ] || { cd /tmp && curl -fsSLo e.deb "https://packages.microsoft.com/repos/edge/pool/main/m/microsoft-edge-stable/microsoft-edge-stable_$EDGE-1_amd64.deb" \
  && dpkg -x e.deb /opt/edge && rm e.deb && ln -s /opt/edge/opt/microsoft/msedge/msedge /opt/chromium-other; }
