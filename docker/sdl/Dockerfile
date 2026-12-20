# The toolchain image plus what the sdl flavours need (Docs/WebPort/DESIGN.md 1.1, work package
# P3.2): SDL2 to link against and run, Mesa's software OpenGL, and Xvfb as a display, so the game
# can open a window, draw and be captured with no screen and no GPU, and xdotool to drive it.
#
#   tar -c docker/sdl/Dockerfile | docker build -f docker/sdl/Dockerfile -t kmr-sdl:r2 -
ARG TOOLCHAIN=kmr-toolchain:fpc-37918075-r4
FROM ${TOOLCHAIN}
RUN apt-get update \
 && apt-get install -y --no-install-recommends libsdl2-dev libgl1 libgl1-mesa-dri libglx-mesa0 \
      xvfb xauth mesa-utils x11-utils imagemagick xdotool \
 && rm -rf /var/lib/apt/lists/*
