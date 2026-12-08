# Runs the official KaM Remake release (a 32-bit Windows program) under Wine on a virtual display,
# to record saves and replays with the official build (Docs/WebPort/trials/T5.md). Built and driven
# by tools/official.sh. OpenGL is Mesa's software renderer; sound goes to a null ALSA device.
FROM debian:trixie-slim
RUN dpkg --add-architecture i386 \
 && apt-get update \
 && DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends \
      wine wine32:i386 xvfb xauth xdotool x11-utils imagemagick \
      libgl1:i386 libglx-mesa0:i386 libgl1-mesa-dri:i386 libgl1-mesa-dri mesa-utils \
      libopenal1:i386 ca-certificates procps \
 && rm -rf /var/lib/apt/lists/*
ENV WINEDEBUG=-all WINEPREFIX=/wine WINEARCH=win32 DISPLAY=:1
RUN useradd -m -u 1001 kmr && mkdir /wine && chown kmr /wine
USER kmr
# Without a sound device the game's OpenAL start-up shows a message box from a thread that has
# not initialised COM, and the box itself fails; a null device lets OpenAL start
RUN printf 'pcm.!default {\n  type null\n}\n' > /home/kmr/.asoundrc \
 && mkdir /home/kmr/game \
 && wineboot --init 2>/dev/null; wineserver -w; true
WORKDIR /home/kmr/game
