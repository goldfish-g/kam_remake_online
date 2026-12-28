# The game's dedicated server (README.md), as tools/multiplayer.sh builds it. It writes its settings
# and its log beside itself, so it runs from /server, which can be a folder in memory
FROM debian:trixie-slim
COPY ["KaM_DedicatedServer", "KaM Remake Server Settings.ini", "/image/"]
RUN mkdir /server && chown 65534:65534 /server
USER 65534:65534
WORKDIR /server
# Nobody but our relay comes here, and it says whom it brings (services/relay, -tell)
ENV KMR_RELAYED=1
EXPOSE 56789
CMD ["sh", "-c", "cp /image/* /server/ && exec /server/KaM_DedicatedServer"]
