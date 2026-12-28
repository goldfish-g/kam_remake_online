# The game server

The game's own dedicated server (`Utils/DedicatedServer/KaM_DedicatedServer.dpr`), compiled for Linux without a window and put alone into an image. Browsers reach it through the relay (`services/relay`). One thing in it is ours: with `KMR_RELAYED=1`, as in the image, it takes the relay's word for who a player is.

- `tools/build.sh server` compiles it. It needs the LNet library, which the repository does not hold; `tools/multiplayer.sh build` fetches the version it was tested with and checks it.
- `interfaces.pas` stands in for the unit of the same name of the Lazarus component library, which a program without a window does not need, and sets up how text is converted, as in the other builds without Windows.
- `KaM Remake Server Settings.ini` goes into the image. **It announces the server nowhere**: neither to the official master server nor into the local network.

The server knows players by their address when it bans one from a room. All browsers come to it from the relay's address, so it goes by the relay's mark instead: `services/relay/README.md`, "Whom a ban meets".
